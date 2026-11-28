package server

import (
	"encoding/json"
	"github.com/bifrost0x/homegrid/internal/store"
	"net/http"
	"strings"
)

func (s *Server) listApps(w http.ResponseWriter, r *http.Request) {
	v, e := s.cfg.Store.Apps(r.Context())
	s.result(w, 200, v, e)
}
func (s *Server) listCategories(w http.ResponseWriter, r *http.Request) {
	v, e := s.cfg.Store.Categories(r.Context())
	s.result(w, 200, v, e)
}

// saveApp creates an application from POST, with defaults for omitted fields,
// or applies the fields of a PATCH body to the stored application.
func (s *Server) saveApp(w http.ResponseWriter, r *http.Request) {
	if r.Method == "POST" {
		v := store.App{CategoryID: 1, OpenInNewTab: true}
		if !decode(w, r, &v, 1<<20) {
			return
		}
		v.ID = 0
		a, e := s.cfg.Store.SaveApp(r.Context(), v, true)
		s.result(w, 201, a, e)
		return
	}
	n, ok := id(w, r)
	if !ok {
		return
	}
	// The body is read before the update transaction starts, so a slow client
	// never holds the database connection.
	var patch json.RawMessage
	if !decode(w, r, &patch, 1<<20) {
		return
	}
	a, e := s.cfg.Store.UpdateApp(r.Context(), n, overlay[store.App](patch))
	s.result(w, 200, a, e)
}
func (s *Server) saveCategory(w http.ResponseWriter, r *http.Request) {
	if r.Method == "POST" {
		var v store.Category
		if !decode(w, r, &v, 1<<20) {
			return
		}
		v.ID = 0
		c, e := s.cfg.Store.SaveCategory(r.Context(), v, true)
		s.result(w, 201, c, e)
		return
	}
	n, ok := id(w, r)
	if !ok {
		return
	}
	var patch json.RawMessage
	if !decode(w, r, &patch, 1<<20) {
		return
	}
	c, e := s.cfg.Store.UpdateCategory(r.Context(), n, overlay[store.Category](patch))
	s.result(w, 200, c, e)
}
func resourceKind(r *http.Request) string {
	if strings.HasPrefix(r.URL.Path, "/api/categories") {
		return "categories"
	}
	return "applications"
}
func (s *Server) deleteResource(w http.ResponseWriter, r *http.Request) {
	n, ok := id(w, r)
	if !ok {
		return
	}
	var e error
	if resourceKind(r) == "applications" {
		var token string
		token, e = s.cfg.Store.DeleteAppWithUndo(r.Context(), n)
		if e == nil {
			w.Header().Set("X-HomeGrid-Undo", token)
		}
	} else {
		e = s.cfg.Store.Delete(r.Context(), resourceKind(r), n)
	}
	if e != nil {
		s.result(w, 0, nil, e)
		return
	}
	w.WriteHeader(204)
}
func (s *Server) reorder(w http.ResponseWriter, r *http.Request) {
	var v struct {
		IDs  []int64        `json:"ids"`
		Move *store.AppMove `json:"move"`
	}
	if !decode(w, r, &v, 1<<20) {
		return
	}
	var moves []store.AppMove
	if v.Move != nil {
		moves = append(moves, *v.Move)
	}
	token, e := s.cfg.Store.ReorderWithUndo(r.Context(), resourceKind(r), v.IDs, moves...)
	if e == nil {
		w.Header().Set("X-HomeGrid-Undo", token)
	}
	s.result(w, 200, map[string]bool{"ok": true}, e)
}
func (s *Server) settings(w http.ResponseWriter, r *http.Request) {
	if r.Method == "GET" || r.Method == "HEAD" {
		v, e := s.cfg.Store.Settings(r.Context())
		s.result(w, 200, v, e)
		return
	}
	var v store.Settings
	if !decode(w, r, &v, 1<<20) {
		return
	}
	v, token, e := s.cfg.Store.SaveSettingsWithUndo(r.Context(), v)
	if e == nil {
		w.Header().Set("X-HomeGrid-Undo", token)
	}
	s.result(w, 200, v, e)
}
