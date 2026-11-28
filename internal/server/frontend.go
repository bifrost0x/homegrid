package server

import (
	"bytes"
	"io/fs"
	"net/http"
	"path"
	"strings"
	"time"
)

func (s *Server) frontend(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" && r.Method != "HEAD" {
		w.Header().Set("Allow", "GET, HEAD")
		fail(w, 405, "method_not_allowed", "Method not allowed")
		return
	}
	p := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
	if p == "" {
		p = "index.html"
	}
	if strings.HasPrefix(p, ".") {
		http.NotFound(w, r)
		return
	}
	if asset, ok := s.static[p]; ok {
		s.serveStatic(w, r, p, asset)
		return
	}
	name := p
	b, e := fs.ReadFile(s.assets, name)
	if e != nil {
		if strings.Contains(path.Base(p), ".") {
			http.NotFound(w, r)
			return
		}
		name = "index.html"
		b, e = fs.ReadFile(s.assets, name)
	}
	if e != nil {
		http.Error(w, "Build the frontend with npm ci and npm run build in frontend/ before starting HomeGrid.", 503)
		return
	}
	switch path.Ext(name) {
	case ".webmanifest":
		// The distroless image has no MIME database to resolve this extension.
		w.Header().Set("Content-Type", "application/manifest+json")
		w.Header().Set("Cache-Control", "no-cache")
	case ".ico":
		w.Header().Set("Content-Type", "image/x-icon")
		w.Header().Set("Cache-Control", cacheControl(name))
	case ".html", "":
		w.Header().Set("Cache-Control", "no-cache")
	default:
		w.Header().Set("Cache-Control", cacheControl(name))
	}
	w.Header().Set("ETag", s.embeddedTag(name, b))
	http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(b))
}

// embeddedTag returns the ETag of an embedded file, computed on first use.
// Embedded files never change while the server runs, and the cache holds at
// most one entry per embedded file.
func (s *Server) embeddedTag(name string, data []byte) string {
	if tag, ok := s.etags.Load(name); ok {
		return tag.(string)
	}
	tag := contentTag(data)
	s.etags.Store(name, tag)
	return tag
}
