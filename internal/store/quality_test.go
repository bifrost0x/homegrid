package store

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestHostnamesBrowsersOpenAreAccepted(t *testing.T) {
	for _, u := range []string{"http://my_service:8080", "http://plex_server.lan:32400", "http://-nas.lan", "http://nas-.lan", "http://NAS.lan.", "http://bücher.lan", "http://xn--bcher-kva.lan", "http://192.168.1.5:8080", "https://[2001:db8::1]:8443"} {
		a := App{Name: "Service", URL: u}
		if e := ValidateApp(&a); e != nil {
			t.Errorf("%s rejected: %v", u, e)
		}
	}
	for _, u := range []string{"http://a!b", "http://a*b", "http://a'b", "http://a(b)", "http://a=b", "http://a;b", "http://a,b", "http://a+b", "http://a<b", "http://a\"b", "http://a%25b", "http://999.1.1.1", "http://0x7f.1"} {
		a := App{Name: "Service", URL: u}
		if e := ValidateApp(&a); !errors.Is(e, ErrInvalid) {
			t.Errorf("%s accepted", u)
		}
	}
}

func TestNamesReplaceControlCharacters(t *testing.T) {
	for name, want := range map[string]string{"\x00Media": "Media", "Med\x00ia": "Med ia", "Media\tServer": "Media Server", "Line\r\n break": "Line break", "Bell\a": "Bell", "C1\u0085x": "C1 x"} {
		a := App{Name: name, URL: "https://media.example"}
		if e := ValidateApp(&a); e != nil || a.Name != want {
			t.Errorf("app name %q: got %q, %v", name, a.Name, e)
		}
		c := Category{Name: name}
		if e := ValidateCategory(&c); e != nil || c.Name != want {
			t.Errorf("category name %q: got %q, %v", name, c.Name, e)
		}
	}
	a := App{Name: "\x00\t\n", URL: "https://media.example"}
	if e := ValidateApp(&a); !errors.Is(e, ErrInvalid) {
		t.Fatal("name of only control characters accepted", e)
	}
	s, e := Open(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	defer s.Close()
	ctx := context.Background()
	d, e := ParseImport([]byte(`{"apps":[{"name":"\u0000Plex","url":"https://plex.example"}]}`))
	if e != nil {
		t.Fatal(e)
	}
	if _, e = s.Import(ctx, d, false); e != nil {
		t.Fatal(e)
	}
	apps, e := s.Apps(ctx)
	if e != nil || len(apps) != 1 || apps[0].Name != "Plex" {
		t.Fatal("import kept a NUL name", apps, e)
	}
	// An entry stored by an earlier version with a tab in its name can still
	// be toggled; the save cleans the name instead of refusing the change.
	if _, e = s.DB.Exec("UPDATE applications SET name=? WHERE id=?", "Old\tName", apps[0].ID); e != nil {
		t.Fatal(e)
	}
	updated, e := s.UpdateApp(ctx, apps[0].ID, func(a *App) error { a.Favorite = true; return nil })
	if e != nil || !updated.Favorite || updated.Name != "Old Name" {
		t.Fatal("legacy name blocked a toggle", updated, e)
	}
}

func TestValidationMessagesNameTheFieldAndCountBytes(t *testing.T) {
	cjk := strings.Repeat("媒", 200) // 600 bytes
	a := App{Name: "Service", URL: "https://media.example", Description: cjk}
	if e := ValidateApp(&a); e == nil || !strings.Contains(e.Error(), "description must be at most 500 bytes") {
		t.Fatal(e)
	}
	a = App{Name: strings.Repeat("ä", 51), URL: "https://media.example"}
	if e := ValidateApp(&a); e == nil || !strings.Contains(e.Error(), "name must be at most 100 bytes") {
		t.Fatal(e)
	}
	a = App{Name: "Service", URL: "https://media.example", Icon: "https://evil.example/x.svg"}
	if e := ValidateApp(&a); e == nil || !strings.Contains(e.Error(), "choose a supported icon") {
		t.Fatal(e)
	}
	c := Category{Name: strings.Repeat("媒", 30)}
	if e := ValidateCategory(&c); e == nil || !strings.Contains(e.Error(), "category name must be at most 80 bytes") {
		t.Fatal(e)
	}
	c = Category{Name: "  "}
	if e := ValidateCategory(&c); e == nil || !strings.Contains(e.Error(), "enter a category name") {
		t.Fatal(e)
	}
	v := normalizeSettings(Settings{Title: strings.Repeat("ü", 51), Theme: "system", Accent: "sage", Density: "comfortable", Radius: "rounded"})
	if e := ValidateSettings(v); e == nil || !strings.Contains(e.Error(), "title must be at most 100 bytes") {
		t.Fatal(e)
	}
}

func TestImportErrorsNameTheEntry(t *testing.T) {
	for _, tc := range []struct{ raw, want string }{
		{`{"apps":[{"name":"Sonarr","url":"http://sonarr.lan"},{"name":"Grafana","url":"http://graf!ana:3000"},{"name":"Plex","url":"http://plex.lan"}]}`,
			`Application 2 ("Grafana"): enter a valid hostname and port (1–65535)`},
		{`{"apps":[{"name":"Sonarr","url":"http://sonarr.lan"},{"name":"","url":"http://plex.lan"}]}`,
			`Application 2: enter a name`},
		{`{"apps":[{"name":"` + strings.Repeat("x", 120) + `","url":"http://plex.lan"}]}`,
			`Application 1 ("` + strings.Repeat("x", 40) + `…"): name must be at most 100 bytes`},
		{`{"apps":[{"name":"Sonarr","url":"http://sonarr.lan","category":"` + strings.Repeat("m", 81) + `"}]}`,
			`Application 1 ("Sonarr"): category name must be at most 80 bytes`},
		{`{"version":1,"apps":[{"name":"Plex","url":"http://plex.lan","category_id":7}],"categories":[],"settings":` + validSettingsJSON + `}`,
			`Application 1 ("Plex"): refers to a category that is not in the file`},
		{`{"version":1,"apps":[],"categories":[{"id":2,"name":"Media"},{"id":2,"name":"Tools"}],"settings":` + validSettingsJSON + `}`,
			`Category 2 ("Tools"): duplicate or invalid category ID`},
		{`{"apps":[{"name":"Plex","url":"http://plex.lan","tags":["media"]}]}`,
			`unsupported field "tags"; choose a HomeGrid backup or a Homepage, Homer or Dashy configuration`},
		{`{"schemaVersion":1,"apps":[]}`,
			`unsupported field "schemaVersion"`},
		{`{"apps":{"name":"Plex"}}`,
			`field "apps" has an unsupported value`},
		{`[]`, `unsupported file`},
	} {
		_, e := ParseImport([]byte(tc.raw))
		if !errors.Is(e, ErrInvalid) || !strings.Contains(e.Error(), tc.want) {
			t.Errorf("%s:\n got %v\nwant %s", tc.raw[:min(len(tc.raw), 60)], e, tc.want)
		}
	}
	// One LAN name with an underscore no longer blocks a whole migration.
	d, e := ParseImport([]byte(`{"apps":[{"name":"Sonarr","url":"http://sonarr.lan"},{"name":"Home Assistant","url":"http://home_assistant:8123/"}]}`))
	if e != nil || len(d.Apps) != 2 {
		t.Fatal(d.Apps, e)
	}
}

func TestNormalizedURLKeepsRoutesAndEscapedSlashes(t *testing.T) {
	same := [][2]string{
		{"https://EXAMPLE.com:443/", "https://example.com"},
		{"https://example.com#section", "https://example.com/"},
		{"http://nas.lan:80/app/", "http://nas.lan/app"},
	}
	for _, p := range same {
		if NormalizedURL(p[0]) != NormalizedURL(p[1]) {
			t.Errorf("%s and %s should be duplicates: %s, %s", p[0], p[1], NormalizedURL(p[0]), NormalizedURL(p[1]))
		}
	}
	different := [][2]string{
		{"http://portainer.lan:9000/#!/1/docker/containers", "http://portainer.lan:9000/#!/2/docker/containers"},
		{"https://pve.lan:8006/#v1:0:=qemu%2F100", "https://pve.lan:8006/#v1:0:=qemu%2F101"},
		{"http://h/a%2Fb/", "http://h/a/b"},
	}
	for _, p := range different {
		if NormalizedURL(p[0]) == NormalizedURL(p[1]) {
			t.Errorf("%s and %s must stay distinct: %s", p[0], p[1], NormalizedURL(p[0]))
		}
	}
}

func TestMergeKeepsHashRoutedViewsOfOneHost(t *testing.T) {
	s, e := Open(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	defer s.Close()
	d, e := ParseImport([]byte(`{"apps":[{"name":"Portainer 1","url":"http://portainer.lan:9000/#!/1/docker/containers"},{"name":"Portainer 2","url":"http://portainer.lan:9000/#!/2/docker/containers"}]}`))
	if e != nil {
		t.Fatal(e)
	}
	if n, e := s.Import(context.Background(), d, false); e != nil || n != 2 {
		t.Fatal("hash-routed views collapsed", n, e)
	}
}

func groupColumnsStored(t *testing.T, s *Store) (string, string) {
	t.Helper()
	var raw string
	if e := s.DB.QueryRow("SELECT value FROM settings WHERE id=1").Scan(&raw); e != nil {
		t.Fatal(e)
	}
	v, e := s.Settings(context.Background())
	if e != nil {
		t.Fatal(e)
	}
	return raw, v.GroupColumns
}

func TestAutomaticGroupLayoutOnlyForFreshInstallations(t *testing.T) {
	t.Run("fresh", func(t *testing.T) {
		s, e := Open(t.TempDir())
		if e != nil {
			t.Fatal(e)
		}
		defer s.Close()
		if _, got := groupColumnsStored(t, s); got != "auto" {
			t.Fatal("fresh installation group layout", got)
		}
		b, e := s.Export(context.Background())
		if e != nil || b.Settings.GroupColumns != "auto" {
			t.Fatal("export lost the automatic layout", b.Settings.GroupColumns, e)
		}
		if e = s.SaveSettings(context.Background(), b.Settings); e != nil {
			t.Fatal("automatic layout rejected", e)
		}
	})
	upgrade := func(t *testing.T, extra string) (*Store, string) {
		t.Helper()
		dir := t.TempDir()
		db, e := sql.Open("sqlite", filepath.Join(dir, "homegrid.db"))
		if e != nil {
			t.Fatal(e)
		}
		for _, name := range []string{"001_initial.sql", "002_favorites.sql", "003_icon_color.sql", "004_undo.sql"} {
			b, e := migrations.ReadFile("migrations/" + name)
			if e != nil {
				t.Fatal(e)
			}
			if _, e = db.Exec(string(b)); e != nil {
				t.Fatal(e)
			}
		}
		if _, e = db.Exec("CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY); INSERT INTO schema_migrations VALUES(1),(2),(3),(4);" + extra); e != nil {
			t.Fatal(e)
		}
		var before string
		db.QueryRow("SELECT value FROM settings WHERE id=1").Scan(&before)
		db.Close()
		s, e := Open(dir)
		if e != nil {
			t.Fatal(e)
		}
		t.Cleanup(func() { s.Close() })
		return s, before
	}
	t.Run("existing administrator", func(t *testing.T) {
		s, before := upgrade(t, "INSERT INTO users(id,username,password_hash) VALUES(1,'owner','hash')")
		raw, got := groupColumnsStored(t, s)
		if raw != before || got != "1" {
			t.Fatal("upgrade changed an existing dashboard", raw, got)
		}
	})
	t.Run("explicit layout before setup", func(t *testing.T) {
		s, before := upgrade(t, `UPDATE settings SET value=json_set(value,'$.group_columns','2')`)
		raw, got := groupColumnsStored(t, s)
		if raw != before || got != "2" {
			t.Fatal("upgrade replaced a stored layout", raw, got)
		}
	})
	t.Run("legacy empty value normalizes to one group", func(t *testing.T) {
		v := normalizeSettings(Settings{})
		if v.GroupColumns != "1" {
			t.Fatal(v.GroupColumns)
		}
	})
}

func TestUpdateAppKeepsOmittedFieldsAndMovesToEndOfCategory(t *testing.T) {
	s := undoStore(t)
	ctx := context.Background()
	media, e := s.SaveCategory(ctx, Category{Name: "Media"}, true)
	if e != nil {
		t.Fatal(e)
	}
	x := undoApp(t, s, "X")
	var b []App
	for _, name := range []string{"B1", "B2", "B3"} {
		a, e := s.SaveApp(ctx, App{Name: name, URL: "https://" + strings.ToLower(name) + ".local", CategoryID: media.ID}, true)
		if e != nil {
			t.Fatal(e)
		}
		b = append(b, a)
	}
	// A one-field change keeps the stored values of every other field.
	got, e := s.UpdateApp(ctx, x.ID, func(a *App) error { a.Favorite = false; return nil })
	if e != nil || got.Name != "X" || got.IconColor != "blue" || got.URL != x.URL || got.SortOrder != x.SortOrder || got.CategoryID != 1 {
		t.Fatal(got, e)
	}
	// Moving to another category places the app last there.
	if _, e = s.UpdateApp(ctx, x.ID, func(a *App) error { a.CategoryID = media.ID; return nil }); e != nil {
		t.Fatal(e)
	}
	apps, _ := s.Apps(ctx)
	var order []string
	for _, a := range apps {
		if a.CategoryID == media.ID {
			order = append(order, a.Name)
		}
	}
	if !reflect.DeepEqual(order, []string{"B1", "B2", "B3", "X"}) {
		t.Fatal("moved app not at the end", order)
	}
	// Saving without a category change keeps the position.
	before, _ := s.Apps(ctx)
	if _, e = s.UpdateApp(ctx, b[0].ID, func(a *App) error { a.Name = "B1 renamed"; return nil }); e != nil {
		t.Fatal(e)
	}
	after, _ := s.Apps(ctx)
	if after[0].ID != before[0].ID || after[0].SortOrder != before[0].SortOrder {
		t.Fatal("rename moved the app", after)
	}
	if _, e = s.UpdateApp(ctx, 999, func(*App) error { return nil }); !errors.Is(e, ErrNotFound) {
		t.Fatal(e)
	}
	if _, e = s.UpdateApp(ctx, x.ID, func(a *App) error { a.CategoryID = 999; return nil }); !errors.Is(e, ErrInvalid) {
		t.Fatal(e)
	}
}

func TestDeletedCategoryAppsFollowGeneralInOrder(t *testing.T) {
	s := undoStore(t)
	ctx := context.Background()
	media, e := s.SaveCategory(ctx, Category{Name: "Media"}, true)
	if e != nil {
		t.Fatal(e)
	}
	add := func(name string, category int64) {
		if _, e := s.SaveApp(ctx, App{Name: name, URL: "https://" + strings.ToLower(name) + ".local", CategoryID: category}, true); e != nil {
			t.Fatal(e)
		}
	}
	add("G-early", 1)
	add("B1", media.ID)
	add("B2", media.ID)
	add("G-late", 1)
	add("B3", media.ID)
	if e = s.Delete(ctx, "categories", media.ID); e != nil {
		t.Fatal(e)
	}
	apps, _ := s.Apps(ctx)
	var order []string
	for _, a := range apps {
		if a.CategoryID != 1 {
			t.Fatal("app left in deleted category", a)
		}
		order = append(order, a.Name)
	}
	if !reflect.DeepEqual(order, []string{"G-early", "G-late", "B1", "B2", "B3"}) {
		t.Fatal(order)
	}
	if e = s.Delete(ctx, "categories", media.ID); !errors.Is(e, ErrNotFound) {
		t.Fatal(e)
	}
}

func TestUpdateCategoryKeepsOmittedFields(t *testing.T) {
	s := undoStore(t)
	ctx := context.Background()
	c, e := s.SaveCategory(ctx, Category{Name: "Media"}, true)
	if e != nil {
		t.Fatal(e)
	}
	if _, e = s.UpdateCategory(ctx, c.ID, func(c *Category) error { c.Name = "Streaming"; return nil }); e != nil {
		t.Fatal(e)
	}
	got, e := s.UpdateCategory(ctx, c.ID, func(c *Category) error { c.Collapsed = true; return nil })
	if e != nil || got.Name != "Streaming" || !got.Collapsed || got.SortOrder != c.SortOrder {
		t.Fatal(got, e)
	}
	if _, e = s.UpdateCategory(ctx, 999, func(*Category) error { return nil }); !errors.Is(e, ErrNotFound) {
		t.Fatal(e)
	}
}

const validSettingsJSON = `{"title":"Home","theme":"system","accent":"sage","density":"comfortable","radius":"rounded"}`
