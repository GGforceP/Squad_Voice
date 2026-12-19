package main

import (
	"bytes"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const panelHost = "voice.example.invalid"

func TestConsoleIntegration(t *testing.T) {
	dir := t.TempDir()
	key, err := rsa.GenerateKey(rand.Reader, 3072)
	if err != nil {
		t.Fatal(err)
	}
	public := filepath.Join(dir, "public.json")
	if err = writeFile(public, map[string]string{"modulus": base64.StdEncoding.EncodeToString(key.N.Bytes())}, 0600); err != nil {
		t.Fatal(err)
	}
	makeRelease := func(version string) (release, []byte, []byte) {
		data := []byte("test fixture " + version)
		info := release{Platform: "win-x64", Version: version, File: "SquadVoice-" + version + "-x64.exe", SHA256: fmt.Sprintf("%x", sha256.Sum256(data)), Size: int64(len(data))}
		payload, _ := json.Marshal(info)
		h := sha256.Sum256(payload)
		sig, err := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, h[:])
		if err != nil {
			t.Fatal(err)
		}
		env, _ := json.Marshal(releaseEnvelope{base64.StdEncoding.EncodeToString(payload), base64.StdEncoding.EncodeToString(sig)})
		return info, env, data
	}
	old, env, exe := makeRelease("1.0.0")
	for name, b := range map[string][]byte{"release.json": env, old.File: exe} {
		if err = os.WriteFile(filepath.Join(dir, name), b, 0600); err != nil {
			t.Fatal(err)
		}
	}
	dataDir := filepath.Join(dir, "data")
	if err = os.MkdirAll(dataDir, 0700); err != nil {
		t.Fatal(err)
	}
	statePath := filepath.Join(dataDir, "state.json")
	s, err := newService(statePath, testGeo(), nil, "")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { s.chat.close() }()
	s.updates, err = openReleaseSource(dir, public)
	if err != nil {
		t.Fatal(err)
	}
	defer s.updates.root.Close()
	s.ownerName = "owner"
	pass := randomToken(24) + "1b"
	for _, name := range []string{"owner", "other"} {
		if _, err := s.admin(command{Action: "account.add", Username: name, Name: &name, Password: pass}); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.attachConsole(panelHost, dataDir, public); err != nil {
		t.Fatal(err)
	}
	if !s.updatesEnabled() || s.state.Console.Packages[0].Version != old.Version {
		t.Fatal("legacy migration")
	}
	desktop := randomToken(32)
	s.sessions[digest(desktop)] = session{UserID: s.state.Accounts["owner"].ID, Expires: time.Now().Add(time.Hour)}
	var sid *http.Cookie
	req := func(route, peer, origin string, body any, status int) *httptest.ResponseRecorder {
		t.Helper()
		buf, _ := json.Marshal(body)
		typ := "application/json"
		if form, ok := body.(map[string][]byte); ok {
			var b bytes.Buffer
			m := multipart.NewWriter(&b)
			for name, data := range form {
				kind := "installer"
				if name == "release.json" {
					kind = "manifest"
				}
				f, err := m.CreateFormFile(kind, name)
				if err != nil {
					t.Fatal(err)
				}
				f.Write(data)
			}
			m.Close()
			buf = b.Bytes()
			typ = m.FormDataContentType()
		}
		method := "POST"
		if route == "/admin/" {
			method = "GET"
		}
		r := httptest.NewRequest(method, "https://"+panelHost+route, bytes.NewReader(buf))
		r.Header.Set("Content-Type", typ)
		r.Header.Set("X-SquadVoice-Peer", peer)
		r.Header.Set("Origin", origin)
		r.Header.Set("X-SV-Console", "1")
		r.Header.Set("X-Revision", fmt.Sprint(s.state.Console.Revision))
		r.Header.Set("Authorization", "Bearer "+desktop)
		if sid != nil {
			r.AddCookie(sid)
		}
		w := httptest.NewRecorder()
		s.servePublic(w, r)
		if w.Code != status {
			t.Fatalf("status %d on %s, want %d", w.Code, route, status)
		}
		if route == "/admin/api/login" && status == 200 {
			sid = w.Result().Cookies()[0]
			if !sid.HttpOnly || !sid.Secure || sid.SameSite != http.SameSiteStrictMode || sid.Path != "/admin/api/" {
				t.Fatal("admin cookie")
			}
			if strings.Contains(w.Body.String(), pass) || strings.Contains(w.Body.String(), "passwordHash") {
				t.Fatal("sensitive response")
			}
		}
		return w
	}
	const origin = "https://" + panelHost
	api := func(route string, b any, status int) *httptest.ResponseRecorder {
		t.Helper()
		return req("/admin/api/"+route, testPeer, origin, b, status)
	}
	req("/admin/", "198.51.100.241", "", nil, 403)
	req("/admin/", testPeerV6, "", nil, 200)
	req("/admin/api/login", testPeer, "https://other.invalid", nil, 403)
	api("state", nil, 401)
	api("login", map[string]bool{"example": true}, 400)
	api("login", map[string]string{"username": "other", "password": pass}, 401)
	api("login", map[string]string{"username": "owner", "password": pass}, 200)
	api("change", change{Action: "account.disable", Username: "owner"}, 400)
	api("change", change{Action: "account.edit", Username: "other", Name: "Member", Role: roleChannel, Managed: []string{"voice-lobby"}}, 200)
	if s.channelRole(s.state.Accounts["other"], "voice-lobby") != roleChannel {
		t.Fatal("channel grant")
	}
	check := func(info release, expected []byte) {
		t.Helper()
		req("/api/v1/client/update", testPeer, "", struct{}{}, 200)
		r := req("/api/v1/client/download", testPeer, "", map[string]string{"version": info.Version, "sha256": info.SHA256}, 200)
		if !bytes.Equal(r.Body.Bytes(), expected) {
			t.Fatal("download differs")
		}
	}
	check(old, exe)
	newer, manifest, data := makeRelease("1.0.1")
	api("upload", map[string][]byte{"release.json": manifest, newer.File: exe}, 400)
	api("upload", map[string][]byte{"release.json": manifest, newer.File: data}, 200)
	check(old, exe)
	api("change", change{Action: "release.switch", ID: s.state.Console.Packages[0].ID, Confirm: true}, 200)
	check(newer, data)
	api("change", change{Action: "release.switch", ID: s.state.Console.Previous, Confirm: true}, 200)
	check(old, exe)
	q := uint64(123)
	enabled := false
	api("change", change{Action: "settings", Name: "Test", Quota: &q, Enabled: &enabled}, 200)
	req("/api/v1/client/update", testPeer, "", struct{}{}, 204)
	api("change", change{Action: "owner.password", Current: pass, Password: randomToken(24) + "1c"}, 200)
	api("state", nil, 401)
	req("/api/v1/client/update", testPeer, "", struct{}{}, 401)
	s.chat.close()
	again, err := newService(statePath, testGeo(), nil, "")
	if err != nil {
		t.Fatal(err)
	}
	s = again
	s.ownerName = "owner"
	if err := s.attachConsole(panelHost, dataDir, public); err != nil {
		t.Fatal(err)
	}
	if s.chat.quota != q<<20 || s.updatesEnabled() || s.state.Workspace != "Test" || len(s.state.Console.Packages) != 2 {
		t.Fatal("stored settings lost")
	}
}
