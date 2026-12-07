package main

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestAccompanimentScope(t *testing.T) {
	const channel = "voice-lobby"
	const song = "accompaniment-fixture"
	mediaServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "ListParticipants") {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		_, _ = io.WriteString(w, `{"participants":[{"identity":"source-voice","state":"ACTIVE","tracks":[{"sid":"TR_current","source":"SCREEN_SHARE_AUDIO"}]},{"identity":"listener-voice","state":"ACTIVE"}]}`)
	}))
	defer mediaServer.Close()
	s, err := newService(filepath.Join(t.TempDir(), "state.json"), testGeo(), newMedia(mediaServer.URL, randomToken(12), randomToken(48)), "ws://test.invalid")
	if err != nil {
		t.Fatal(err)
	}
	defer s.chat.close()
	for _, name := range []string{"source", "listener", "observer"} {
		s.state.Accounts[name] = account{user: user{ID: name, Username: name, Name: name}, Enabled: true}
		s.sessions[digest(name)] = session{UserID: name, Expires: time.Now().Add(time.Hour)}
	}
	for _, name := range []string{"source", "listener"} {
		id := name + "-voice"
		s.leases[id] = &lease{Identity: id, Channel: channel, Room: "voice-lobby-5", UserID: name, Session: digest(name), Cancel: func() {}}
	}
	request := func(name, path, body string, want int) string {
		t.Helper()
		r := httptest.NewRequest(http.MethodPost, "/api/v1/"+path, strings.NewReader(body))
		r.Header.Set("X-SquadVoice-Peer", testPeer)
		r.Header.Set("Authorization", "Bearer "+name)
		w := httptest.NewRecorder()
		s.servePublic(w, r)
		if w.Code != want {
			t.Fatalf("%s %s got %d, expected %d: %s", name, path, w.Code, want, w.Body)
		}
		return w.Body.String()
	}
	submit := func(name, track string, want int) {
		t.Helper()
		request(name, "voice/accompaniment", `{"leaseId":"source-voice","trackId":"`+track+`","details":{"title":"`+song+`","playing":true,"positionMs":-1,"durationMs":210000}}`, want)
	}
	visible := func(name string, want bool) {
		t.Helper()
		if body := request(name, "workspace", "{}", http.StatusOK); strings.Contains(body, song) != want {
			t.Fatalf("unexpected playback visibility for %s: %s", name, body)
		}
	}
	submit("observer", "TR_current", http.StatusForbidden)
	submit("source", "TR_old", http.StatusOK)
	visible("listener", false)
	submit("source", "TR_current", http.StatusOK)
	visible("listener", true)
	visible("observer", false)
	fixture := image.NewRGBA(image.Rect(0, 0, 16, 16))
	var icon, cover bytes.Buffer
	if err := png.Encode(&icon, fixture); err != nil {
		t.Fatal(err)
	}
	if err := jpeg.Encode(&cover, fixture, nil); err != nil {
		t.Fatal(err)
	}
	iconPNG, coverJPEG := base64.StdEncoding.EncodeToString(icon.Bytes()), base64.StdEncoding.EncodeToString(cover.Bytes())
	request("source", "voice/accompaniment", fmt.Sprintf(`{"leaseId":"source-voice","trackId":"TR_current","details":{"title":%q},"artwork":{"iconPng":%q,"coverJpeg":%q}}`, song, iconPNG, coverJPEG), http.StatusOK)
	submit("source", "TR_current", http.StatusOK)
	report := s.leases["source-voice"].Accompaniment
	if report.ArtworkID == "" {
		t.Fatal("report has no artwork reference")
	}
	artworkRequest := fmt.Sprintf(`{"channelId":%q,"memberId":"source-voice","trackId":"TR_current","artworkId":%q}`, channel, report.ArtworkID)
	if workspace := request("listener", "workspace", "{}", http.StatusOK); !strings.Contains(workspace, report.ArtworkID) ||
		strings.Contains(workspace, iconPNG) || strings.Contains(workspace, coverJPEG) {
		t.Fatal("workspace did not return the artwork reference by itself")
	}
	if response := request("listener", "voice/accompaniment-artwork", artworkRequest, http.StatusOK); !strings.Contains(response, iconPNG) || !strings.Contains(response, coverJPEG) {
		t.Fatal("listener did not receive the artwork")
	}
	request("observer", "voice/accompaniment-artwork", artworkRequest, http.StatusForbidden)
	if pos := report.snapshot("TR_current", report.received.Add(time.Second)).Details.PositionMS; pos == nil || *pos != 1000 {
		t.Fatalf("playing timeline did not advance from the sanitized position: %v", pos)
	}
	request("source", "voice/accompaniment", `{"leaseId":"source-voice","trackId":"TR_old","details":null}`, http.StatusOK)
	visible("listener", true)
	s.state.setRoomRules(channel, "listener", roomRules{Listen: time.Now().Add(time.Minute).UnixMilli()})
	visible("listener", false)
	request("listener", "voice/accompaniment-artwork", artworkRequest, http.StatusForbidden)
	s.state.setRoomRules(channel, "listener", roomRules{})
	report.received = time.Now().Add(-accompanimentTTL)
	visible("listener", false)
	request("listener", "voice/accompaniment-artwork", artworkRequest, http.StatusNotFound)
	request("source", "voice/accompaniment", `{"leaseId":"source-voice","trackId":"TR_current","details":{"title":"next track"}}`, http.StatusOK)
	if current := s.leases["source-voice"].Accompaniment; current.artwork.IconPNG != iconPNG || current.artwork.CoverJPEG != "" {
		t.Fatal("the prior song's cover leaked into the next song")
	}
}
