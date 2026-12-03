package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"github.com/bifrost0x/homegrid/internal/icondiscovery"
	"github.com/bifrost0x/homegrid/internal/store"
	_ "golang.org/x/image/webp"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func (s *Server) upload(w http.ResponseWriter, r *http.Request) {
	select {
	case s.uploadSlots <- struct{}{}:
		defer func() { <-s.uploadSlots }()
	default:
		fail(w, 429, "rate_limit", "Please try the image upload again shortly")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 6<<20)
	reader, e := r.MultipartReader()
	if e != nil {
		fail(w, 400, "validation", "Choose a PNG, JPEG or WebP image")
		return
	}
	part, e := reader.NextPart()
	if e != nil || part.FormName() != "file" {
		fail(w, 400, "validation", "Upload an image in the file field")
		return
	}
	raw, e := io.ReadAll(io.LimitReader(part, (5<<20)+1))
	part.Close()
	if e != nil {
		fail(w, 400, "validation", "Unable to read image")
		return
	}
	if len(raw) > 5<<20 {
		fail(w, 413, "too_large", "Images must be at most 5 MB")
		return
	}
	if _, e = reader.NextPart(); e != io.EOF {
		fail(w, 400, "validation", "Upload exactly one image")
		return
	}
	cfg, format, e := image.DecodeConfig(bytes.NewReader(raw))
	if e != nil || (format != "png" && format != "jpeg" && format != "webp") || cfg.Width < 1 || cfg.Height < 1 || int64(cfg.Width)*int64(cfg.Height) > 16000000 {
		fail(w, 400, "validation", "Use a valid PNG, JPEG or WebP with at most 16 million pixels")
		return
	}
	img, _, e := image.Decode(bytes.NewReader(raw))
	if e != nil {
		fail(w, 400, "validation", "Image could not be decoded")
		return
	}
	img = encodable(img)
	var out bytes.Buffer
	ext := "png"
	if format == "jpeg" {
		ext = "jpg"
		e = jpeg.Encode(&out, img, &jpeg.Options{Quality: 90})
	} else {
		e = png.Encode(&out, img)
	}
	if e != nil {
		fail(w, 400, "validation", "Unable to process image")
		return
	}
	url, e := s.storeImage(out.Bytes(), ext)
	if e != nil {
		s.result(w, 0, nil, e)
		return
	}
	write(w, 201, map[string]string{"url": url})
}

// encodable converts decoded images that the PNG and JPEG encoders would read
// pixel by pixel through color.Color, which allocates for every pixel and more
// than doubled the memory one upload needs. 16-bit images become 8-bit, the
// depth browsers display, and CMYK becomes RGB. Both conversions reuse the
// decoded pixel buffer: every output byte is written at or before the offset
// of the input bytes it is computed from.
func encodable(img image.Image) image.Image {
	switch m := img.(type) {
	case *image.NRGBA64:
		return &image.NRGBA{Pix: highBytes(m.Pix, m.Stride, 4*m.Rect.Dx(), m.Rect.Dy()), Stride: 4 * m.Rect.Dx(), Rect: m.Rect}
	case *image.RGBA64:
		return &image.RGBA{Pix: highBytes(m.Pix, m.Stride, 4*m.Rect.Dx(), m.Rect.Dy()), Stride: 4 * m.Rect.Dx(), Rect: m.Rect}
	case *image.Gray16:
		return &image.Gray{Pix: highBytes(m.Pix, m.Stride, m.Rect.Dx(), m.Rect.Dy()), Stride: m.Rect.Dx(), Rect: m.Rect}
	case *image.CMYK:
		for y := 0; y < m.Rect.Dy(); y++ {
			row := m.Pix[y*m.Stride : y*m.Stride+4*m.Rect.Dx()]
			for i := 0; i < len(row); i += 4 {
				row[i], row[i+1], row[i+2] = color.CMYKToRGB(row[i], row[i+1], row[i+2], row[i+3])
				row[i+3] = 0xff
			}
		}
		return &image.RGBA{Pix: m.Pix, Stride: m.Stride, Rect: m.Rect}
	}
	return img
}

// highBytes keeps the most significant byte of each big-endian 16-bit sample
// and packs the rows, in place.
func highBytes(pix []byte, stride, samples, rows int) []byte {
	for y := 0; y < rows; y++ {
		src, dst := pix[y*stride:], pix[y*samples:]
		for i := 0; i < samples; i++ {
			dst[i] = src[2*i]
		}
	}
	return pix[:samples*rows]
}

// storeImage saves already re-encoded image bytes under their content hash and
// returns the public /uploads path.
func (s *Server) storeImage(data []byte, ext string) (string, error) {
	s.uploadsMu.Lock()
	defer s.uploadsMu.Unlock()
	sum := sha256.Sum256(data)
	name := hex.EncodeToString(sum[:]) + "." + ext
	dir := filepath.Join(s.cfg.DataDir, "uploads")
	if e := os.MkdirAll(dir, 0700); e != nil {
		return "", e
	}
	info, e := os.Stat(dir)
	if e != nil {
		return "", e
	}
	if e = os.Chmod(dir, info.Mode().Perm()&0700); e != nil {
		return "", e
	}
	if e = writeFileAtomic(dir, name, data); e != nil {
		return "", e
	}
	return "/uploads/" + name, nil
}

// writeFileAtomic stores data under dir/name so that readers only ever observe a
// complete file. Upload names are content hashes, so replacing an existing file
// is safe and also repairs a file truncated by an earlier interrupted write.
// The temporary name starts with a dot and never matches a servable upload path.
func writeFileAtomic(dir, name string, data []byte) (err error) {
	f, err := os.CreateTemp(dir, ".upload-*")
	if err != nil {
		return err
	}
	tmp := f.Name()
	defer func() {
		if err != nil {
			os.Remove(tmp)
		}
	}()
	if _, err = f.Write(data); err != nil {
		f.Close()
		return err
	}
	if err = f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(dir, name))
}

// removeStaleUploadTemps deletes temporary upload files left behind when the
// process stopped between creating and renaming them. Only files older than
// cutoff are touched, so a concurrent upload in progress is never affected.
// Failures are logged; they never prevent startup.
func (s *Server) removeStaleUploadTemps(cutoff time.Time) {
	dir := filepath.Join(s.cfg.DataDir, "uploads")
	entries, e := os.ReadDir(dir)
	if e != nil {
		if !os.IsNotExist(e) {
			s.cfg.Logger.Warn("unable to inspect uploads", "error", e)
		}
		return
	}
	for _, entry := range entries {
		if !entry.Type().IsRegular() || !strings.HasPrefix(entry.Name(), ".upload-") {
			continue
		}
		info, e := entry.Info()
		if e != nil || !info.ModTime().Before(cutoff) {
			continue
		}
		if e = os.Remove(filepath.Join(dir, entry.Name())); e != nil && !os.IsNotExist(e) {
			s.cfg.Logger.Warn("unable to remove stale upload", "file", entry.Name(), "error", e)
		}
	}
}

// discoverIcon asks the service at the given URL for its icon and stores the
// re-encoded result like an upload. Only an authenticated administrator can
// trigger it, for one URL per request, bounded by the image work slots.
func (s *Server) discoverIcon(w http.ResponseWriter, r *http.Request) {
	var body struct {
		URL string `json:"url"`
	}
	if !decode(w, r, &body, 4096) {
		return
	}
	if e := store.ValidateApp(&store.App{Name: "icon", URL: body.URL}); e != nil {
		fail(w, 400, "validation", "Enter an HTTP or HTTPS URL without credentials")
		return
	}
	select {
	case s.imageSlots <- struct{}{}:
		defer func() { <-s.imageSlots }()
	default:
		fail(w, 429, "rate_limit", "Please try again shortly")
		return
	}
	found, e := s.icons.Discover(r.Context(), body.URL)
	switch {
	case errors.Is(e, icondiscovery.ErrInvalidURL):
		fail(w, 400, "validation", "Enter an HTTP or HTTPS URL without credentials")
		return
	case errors.Is(e, icondiscovery.ErrUnreachable):
		fail(w, 502, "unreachable", "HomeGrid could not reach this service")
		return
	case e != nil:
		fail(w, 404, "not_found", "This service does not offer an icon HomeGrid can use")
		return
	}
	var out bytes.Buffer
	if e = png.Encode(&out, found.Icon); e != nil {
		s.result(w, 0, nil, e)
		return
	}
	url, e := s.storeImage(out.Bytes(), "png")
	if e != nil {
		s.result(w, 0, nil, e)
		return
	}
	write(w, 201, map[string]string{"url": url, "title": found.Title})
}
func (s *Server) serveUpload(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !store.ValidUpload("/uploads/" + name) {
		fail(w, 404, "not_found", "Image not found")
		return
	}
	f, e := os.Open(filepath.Join(s.cfg.DataDir, "uploads", name))
	if e != nil {
		fail(w, 404, "not_found", "Image not found")
		return
	}
	defer f.Close()
	info, e := f.Stat()
	if e != nil || !info.Mode().IsRegular() {
		fail(w, 404, "not_found", "Image not found")
		return
	}
	contentType := "image/png"
	if strings.HasSuffix(name, ".jpg") {
		contentType = "image/jpeg"
	} else if strings.HasSuffix(name, ".webp") {
		contentType = "image/webp"
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", "inline")
	// The name is the SHA-256 of the content, so it never refers to other
	// bytes and browsers may keep the image. It stays private because
	// uploads are only served with a session.
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	w.Header().Set("ETag", `"`+strings.TrimSuffix(name, filepath.Ext(name))+`"`)
	http.ServeContent(w, r, name, info.ModTime(), f)
}
