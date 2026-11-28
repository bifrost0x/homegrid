package server

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/bifrost0x/homegrid/internal/store"
)

func errorMessage(t *testing.T, body []byte) string {
	t.Helper()
	var v struct {
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if e := json.Unmarshal(body, &v); e != nil {
		t.Fatal(e, string(body))
	}
	return v.Error.Message
}

func TestPartialPatchKeepsNewerEdits(t *testing.T) {
	c, _ := newClient(t)
	c.setup()
	var cat, other map[string]any
	json.Unmarshal(c.req("POST", "/api/categories", map[string]any{"name": "Media"}, 201), &cat)
	json.Unmarshal(c.req("POST", "/api/categories", map[string]any{"name": "Tools"}, 201), &other)
	var stale map[string]any
	json.Unmarshal(c.req("POST", "/api/apps", map[string]any{"name": "Plex", "url": "http://plex.lan:32400", "category_id": cat["id"], "icon_color": "rose", "open_in_new_tab": false}, 201), &stale)
	c.req("POST", "/api/apps", map[string]any{"name": "Grafana", "url": "http://grafana.lan", "category_id": other["id"]}, 201)
	// Another device fixes the URL with a full resource, as before.
	edited := map[string]any{}
	for k, v := range stale {
		edited[k] = v
	}
	edited["url"] = "http://plex.lan:32401"
	c.req("PATCH", "/api/apps/1", edited, 200)
	// A one-field toggle no longer restores the stale URL.
	var app map[string]any
	json.Unmarshal(c.req("PATCH", "/api/apps/1", map[string]any{"favorite": true}, 200), &app)
	if app["url"] != "http://plex.lan:32401" || app["favorite"] != true || app["icon_color"] != "rose" || app["open_in_new_tab"] != false || app["category_id"] != cat["id"] {
		t.Fatal("partial PATCH changed omitted fields", app)
	}
	// A category change through PATCH puts the application last in its new category.
	json.Unmarshal(c.req("PATCH", "/api/apps/1", map[string]any{"category_id": other["id"]}, 200), &app)
	var apps []map[string]any
	json.Unmarshal(c.req("GET", "/api/apps", nil, 200), &apps)
	if apps[len(apps)-1]["name"] != "Plex" || apps[len(apps)-1]["category_id"] != other["id"] {
		t.Fatal("moved application not at the end", apps)
	}
	c.req("PATCH", "/api/categories/2", map[string]any{"name": "Streaming"}, 200)
	var got map[string]any
	json.Unmarshal(c.req("PATCH", "/api/categories/2", map[string]any{"collapsed": true}, 200), &got)
	if got["name"] != "Streaming" || got["collapsed"] != true {
		t.Fatal("collapse toggle reverted the rename", got)
	}
	c.req("PATCH", "/api/apps/1", map[string]any{"unexpected": true}, 400)
	c.req("PATCH", "/api/apps/999", map[string]any{"favorite": true}, 404)
	c.req("PATCH", "/api/categories/999", map[string]any{"collapsed": true}, 404)
	c.req("PATCH", "/api/apps/1", map[string]any{"url": "javascript:alert(1)"}, 400)
	// POST keeps its defaults for omitted fields.
	json.Unmarshal(c.req("POST", "/api/apps", map[string]any{"name": "Default", "url": "http://default.lan"}, 201), &app)
	if app["icon_color"] != "auto" || app["open_in_new_tab"] != true || app["category_id"] != float64(1) {
		t.Fatal("POST defaults changed", app)
	}
}

func TestConflictMessagesHaveNoSentinelPrefix(t *testing.T) {
	c, _ := newClient(t)
	c.setup()
	body := c.req("POST", "/api/undo", map[string]string{"token": strings.Repeat("0", 64)}, 409)
	if got := errorMessage(t, body); got != "this action expired, was already undone, or its target has changed" {
		t.Fatalf("%q", got)
	}
	c.req("POST", "/api/examples", nil, 200)
	if got := errorMessage(t, c.req("POST", "/api/examples", nil, 409)); got != "examples can only be loaded on an empty dashboard" {
		t.Fatalf("%q", got)
	}
}

func TestControlCharactersInNamesBecomeSpaces(t *testing.T) {
	c, _ := newClient(t)
	c.setup()
	var category map[string]any
	json.Unmarshal(c.req("POST", "/api/categories", map[string]any{"name": "\u0000Media\tLibrary"}, 201), &category)
	if category["name"] != "Media Library" {
		t.Fatal(category)
	}
	c.req("POST", "/api/apps", map[string]any{"name": "\u0000", "url": "https://plex.example"}, 400)
	data := map[string]any{"apps": []any{map[string]any{"name": "Sonarr", "url": "https://sonarr.example"}, map[string]any{"name": "Pl\u0000ex", "url": "https://plex.example"}}}
	c.req("POST", "/api/import/apply", map[string]any{"data": data, "mode": "merge", "confirm": true}, 200)
	var apps []map[string]any
	json.Unmarshal(c.req("GET", "/api/apps", nil, 200), &apps)
	if len(apps) != 2 || apps[1]["name"] != "Pl ex" {
		t.Fatal("import kept a control character", apps)
	}
}

func TestImportPreviewNamesTheInvalidEntry(t *testing.T) {
	c, _ := newClient(t)
	c.setup()
	data := map[string]any{"apps": []any{
		map[string]any{"name": "Sonarr", "url": "http://sonarr.lan"},
		map[string]any{"name": "Home Assistant", "url": "http://home_assistant:8123/"},
		map[string]any{"name": "Grafana", "url": "http://graf!ana:3000"},
	}}
	if got := errorMessage(t, c.req("POST", "/api/import/preview", data, 400)); got != `Application 3 ("Grafana"): enter a valid hostname and port (1–65535)` {
		t.Fatalf("%q", got)
	}
	data["apps"] = data["apps"].([]any)[:2]
	c.req("POST", "/api/import/apply", map[string]any{"data": data, "mode": "merge", "confirm": true}, 200)
	c.req("POST", "/api/apps", map[string]any{"name": "NAS", "url": "http://-nas.lan:5000"}, 201)
}

func TestForwardedForUsesEveryHeaderLine(t *testing.T) {
	c, _ := newClient(t)
	s := c.h.(*Server)
	s.cfg.TrustedProxies = []netip.Prefix{netip.MustParsePrefix("192.0.2.0/24")}
	r := httptest.NewRequest("GET", "/api/health", nil)
	r.RemoteAddr = "192.0.2.1:9999"
	// The client sends its own line; the proxy appends the real address.
	r.Header.Add("X-Forwarded-For", "203.0.113.99")
	r.Header.Add("X-Forwarded-For", "198.51.100.20")
	if got := s.clientIP(r); got != "198.51.100.20" {
		t.Fatal("forged first line chosen", got)
	}
	r.Header.Del("X-Forwarded-For")
	r.Header.Add("X-Forwarded-For", "203.0.113.99, 198.51.100.20")
	r.Header.Add("X-Forwarded-For", "192.0.2.7")
	if got := s.clientIP(r); got != "198.51.100.20" {
		t.Fatal("trusted hop on a later line not skipped", got)
	}
	r.Header.Del("X-Forwarded-For")
	r.Header.Add("X-Forwarded-For", "198.51.100.20")
	r.Header.Add("X-Forwarded-For", "garbage")
	if got := s.clientIP(r); got != "192.0.2.1" {
		t.Fatal("malformed entry did not fail closed to the peer", got)
	}
}

// stalledBody reports when a handler starts reading it and then blocks until
// released, like a client that announced a body and never sends it.
type stalledBody struct {
	started chan struct{}
	release chan struct{}
	once    sync.Once
}

func (b *stalledBody) Read([]byte) (int, error) {
	b.once.Do(func() { close(b.started) })
	<-b.release
	return 0, io.ErrUnexpectedEOF
}

func TestStalledSignInBodiesDoNotBlockSignIn(t *testing.T) {
	c, _ := newClient(t)
	c.setup()
	c.req("POST", "/api/auth/logout", nil, 204)
	var session struct {
		CSRF string `json:"csrf_token"`
	}
	json.Unmarshal(c.req("GET", "/api/auth/session", nil, 200), &session)
	c.csrf = session.CSRF
	var wg sync.WaitGroup
	var bodies []*stalledBody
	for i := 0; i < cap(c.h.(*Server).passwordSlots); i++ {
		b := &stalledBody{started: make(chan struct{}), release: make(chan struct{})}
		bodies = append(bodies, b)
		r := httptest.NewRequest("POST", "/api/auth/login", b)
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-CSRF-Token", c.csrf)
		for _, cookie := range c.cookies {
			r.AddCookie(cookie)
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			c.h.ServeHTTP(httptest.NewRecorder(), r)
		}()
	}
	defer func() {
		for _, b := range bodies {
			close(b.release)
		}
		wg.Wait()
	}()
	for _, b := range bodies {
		select {
		case <-b.started:
		case <-time.After(5 * time.Second):
			t.Fatal("stalled request never reached the handler")
		}
	}
	c.loginAs(oldPassword, 200)
}

func TestBusyPasswordSlotsDoNotUseUpAttempts(t *testing.T) {
	c, _ := newClient(t)
	c.setup()
	c.req("POST", "/api/auth/logout", nil, 204)
	var session struct {
		CSRF string `json:"csrf_token"`
	}
	json.Unmarshal(c.req("GET", "/api/auth/session", nil, 200), &session)
	c.csrf = session.CSRF
	s := c.h.(*Server)
	s.passwordSlots <- struct{}{}
	s.passwordSlots <- struct{}{}
	for i := 0; i < limitAttempts+2; i++ {
		body := c.req("POST", "/api/auth/login", map[string]string{"username": "admin", "password": oldPassword}, 429)
		if got := errorMessage(t, body); got != "Please try again shortly" {
			t.Fatal(got)
		}
	}
	<-s.passwordSlots
	<-s.passwordSlots
	c.loginAs(oldPassword, 200)
}

func TestUploadConvertsSixteenBitImagesToEightBit(t *testing.T) {
	c, db := newClient(t)
	c.setup()
	src := image.NewNRGBA64(image.Rect(0, 0, 3, 2))
	src.SetNRGBA64(0, 0, color.NRGBA64{R: 0x12ff, G: 0x3400, B: 0xabcd, A: 0xffff})
	src.SetNRGBA64(2, 1, color.NRGBA64{R: 0xff00, G: 0x0101, B: 0x7f7f, A: 0x8000})
	var raw bytes.Buffer
	png.Encode(&raw, src)
	url := c.uploadImage(raw.Bytes(), 201)
	stored := c.req("GET", url, nil, 200)
	img, e := png.Decode(bytes.NewReader(stored))
	if e != nil {
		t.Fatal(e)
	}
	out, ok := img.(*image.NRGBA)
	if !ok {
		t.Fatalf("stored %T, want 8-bit NRGBA", img)
	}
	if got := out.NRGBAAt(0, 0); got != (color.NRGBA{0x12, 0x34, 0xab, 0xff}) {
		t.Fatal(got)
	}
	if got := out.NRGBAAt(2, 1); got != (color.NRGBA{0xff, 0x01, 0x7f, 0x80}) {
		t.Fatal(got)
	}
	_ = db
}

func TestEncodableConvertsInPlace(t *testing.T) {
	// A sub-image keeps the parent's stride, so rows are not contiguous.
	parent := image.NewRGBA64(image.Rect(0, 0, 4, 3))
	for y := 0; y < 3; y++ {
		for x := 0; x < 4; x++ {
			parent.SetRGBA64(x, y, color.RGBA64{uint16(x) << 8, uint16(y) << 8, 0x7fff, 0xffff})
		}
	}
	sub := parent.SubImage(image.Rect(1, 1, 3, 3)).(*image.RGBA64)
	got := encodable(sub).(*image.RGBA)
	for y := 1; y < 3; y++ {
		for x := 1; x < 3; x++ {
			if c := got.RGBAAt(x, y); c != (color.RGBA{uint8(x), uint8(y), 0x7f, 0xff}) {
				t.Fatalf("(%d,%d) = %v", x, y, c)
			}
		}
	}
	gray := image.NewGray16(image.Rect(0, 0, 2, 1))
	gray.SetGray16(1, 0, color.Gray16{0xa0ff})
	if c := encodable(gray).(*image.Gray).GrayAt(1, 0); c.Y != 0xa0 {
		t.Fatal(c)
	}
	cmyk := image.NewCMYK(image.Rect(0, 0, 2, 1))
	want := color.CMYK{C: 10, M: 200, Y: 30, K: 40}
	cmyk.SetCMYK(1, 0, want)
	r, g, b := color.CMYKToRGB(want.C, want.M, want.Y, want.K)
	if c := encodable(cmyk).(*image.RGBA).RGBAAt(1, 0); c != (color.RGBA{r, g, b, 0xff}) {
		t.Fatal(c)
	}
	nrgba := image.NewNRGBA(image.Rect(0, 0, 1, 1))
	if encodable(nrgba) != image.Image(nrgba) {
		t.Fatal("8-bit image was converted")
	}
}

func TestUploadsDoNotWaitForIconLookups(t *testing.T) {
	c, _ := newClient(t)
	c.setup()
	s := c.h.(*Server)
	var raw bytes.Buffer
	png.Encode(&raw, image.NewRGBA(image.Rect(0, 0, 2, 2)))
	for i := 0; i < cap(s.imageSlots); i++ {
		s.imageSlots <- struct{}{}
	}
	c.uploadImage(raw.Bytes(), 201)
	s.uploadSlots <- struct{}{}
	c.uploadImage(raw.Bytes(), 429)
	<-s.uploadSlots
}

func conditional(h http.Handler, path, encoding, tag string, cookies []*http.Cookie) *httptest.ResponseRecorder {
	r := httptest.NewRequest("GET", path, nil)
	if encoding != "" {
		r.Header.Set("Accept-Encoding", encoding)
	}
	if tag != "" {
		r.Header.Set("If-None-Match", tag)
	}
	for _, cookie := range cookies {
		r.AddCookie(cookie)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestCachingOfAssetsPagesAndUploads(t *testing.T) {
	db, e := store.Open(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { db.Close() })
	assets := fstest.MapFS{
		"index.html":             {Data: []byte("<!doctype html>")},
		"manifest.webmanifest":   {Data: []byte(`{"name":"HomeGrid"}`)},
		"assets/app-1a2b.js":     {Data: []byte(strings.Repeat("console.log('homegrid');", 100))},
		"assets/font-3c4d.woff2": {Data: []byte("wOF2font")},
		"backgrounds/dune.webp":  {Data: []byte("RIFFwebp")},
	}
	s, e := New(Config{Store: db, DataDir: db.DataDir, Assets: assets})
	if e != nil {
		t.Fatal(e)
	}
	immutable := "public, max-age=31536000, immutable"
	tags := map[string]bool{}
	for _, tc := range []struct{ path, encoding, cache string }{
		{"/assets/app-1a2b.js", "gzip", immutable},
		{"/assets/app-1a2b.js", "identity", immutable},
		{"/assets/font-3c4d.woff2", "", immutable},
		{"/backgrounds/dune.webp", "", "public, max-age=3600"},
		{"/", "", "no-cache"},
		{"/settings", "", "no-cache"},
		{"/manifest.webmanifest", "", "no-cache"},
	} {
		w := conditional(s, tc.path, tc.encoding, "", nil)
		tag := w.Header().Get("ETag")
		if w.Code != 200 || w.Header().Get("Cache-Control") != tc.cache || !strings.HasPrefix(tag, `"`) || !strings.HasSuffix(tag, `"`) {
			t.Fatal(tc.path, tc.encoding, w.Code, w.Header())
		}
		if tc.path != "/settings" {
			if tags[tag] {
				t.Fatal("representations share a validator", tc.path, tc.encoding, tag)
			}
			tags[tag] = true
		}
		if again := conditional(s, tc.path, tc.encoding, tag, nil); again.Code != 304 || again.Body.Len() != 0 {
			t.Fatal("validator not honored", tc.path, again.Code)
		}
	}
	if w := conditional(s, "/assets/missing-9z.js", "", "", nil); w.Code != 404 || strings.Contains(w.Header().Get("Cache-Control"), "immutable") {
		t.Fatal("missing asset cached", w.Code, w.Header())
	}
	gz := conditional(s, "/assets/app-1a2b.js", "gzip", "", nil).Header().Get("ETag")
	if w := conditional(s, "/assets/app-1a2b.js", "identity", gz, nil); w.Code != 200 {
		t.Fatal("gzip validator matched the identity representation", w.Code)
	}

	c := &client{t: t, h: s}
	c.setup()
	var raw bytes.Buffer
	png.Encode(&raw, image.NewRGBA(image.Rect(0, 0, 2, 2)))
	url := c.uploadImage(raw.Bytes(), 201)
	w := conditional(s, url, "", "", c.cookies)
	hash := strings.TrimSuffix(strings.TrimPrefix(url, "/uploads/"), ".png")
	if w.Code != 200 || w.Header().Get("Cache-Control") != "private, max-age=31536000, immutable" || w.Header().Get("ETag") != `"`+hash+`"` {
		t.Fatal(w.Code, w.Header())
	}
	if again := conditional(s, url, "", `"`+hash+`"`, c.cookies); again.Code != 304 {
		t.Fatal("upload validator not honored", again.Code)
	}
	for _, tc := range []struct {
		path    string
		cookies []*http.Cookie
		status  int
	}{{url, nil, 401}, {"/uploads/" + strings.Repeat("a", 64) + ".png", c.cookies, 404}} {
		if w := conditional(s, tc.path, "", "", tc.cookies); w.Code != tc.status || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatal("error response cacheable", tc.path, w.Code, w.Header())
		}
	}
}
