package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"image"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode"
)

const accompanimentTTL = 12 * time.Second
const longestTrackMS = int64(12 * time.Hour / time.Millisecond)

var accompanimentTrackID = regexp.MustCompile(`^TR_[A-Za-z0-9_-]{1,60}$`)

type playbackDetails struct {
	Title      string   `json:"title"`
	Artist     string   `json:"artist,omitempty"`
	Playing    *bool    `json:"playing,omitempty"`
	PositionMS *int64   `json:"positionMs,omitempty"`
	DurationMS *int64   `json:"durationMs,omitempty"`
	Rate       *float64 `json:"rate,omitempty"`
}

type accompanimentPresence struct {
	TrackID   string           `json:"trackId"`
	Details   *playbackDetails `json:"details,omitempty"`
	ArtworkID string           `json:"artworkId,omitempty"`
}

type accompanimentArtwork struct {
	IconPNG   string `json:"iconPng,omitempty"`
	CoverJPEG string `json:"coverJpeg,omitempty"`
}

type accompanimentReport struct {
	accompanimentPresence
	artwork  accompanimentArtwork
	received time.Time
}

// Stored only on the authenticated connection's lease and exposed only while the matching track is live.
func (s *service) reportAccompaniment(w http.ResponseWriter, r *http.Request, key tokenKey) {
	var report struct {
		LeaseID string                `json:"leaseId"`
		TrackID string                `json:"trackId"`
		Details *playbackDetails      `json:"details"`
		Artwork *accompanimentArtwork `json:"artwork"`
	}
	if !readBody(w, r, &report) {
		return
	}
	voice := s.leases[report.LeaseID]
	if voice == nil || voice.Session != key || voice.Cancel == nil {
		failure(w, http.StatusForbidden, "voice_required")
		return
	}
	if !accompanimentTrackID.MatchString(report.TrackID) {
		failure(w, http.StatusBadRequest, "invalid_request")
		return
	}
	details := report.Details
	if details != nil {
		details.Title = playbackText(details.Title, 120)
		details.Artist = playbackText(details.Artist, 100)
		if details.Rate != nil && (*details.Rate < .25 || *details.Rate > 4) {
			details.Rate = nil
		}
		if details.DurationMS == nil || *details.DurationMS <= 0 || *details.DurationMS > longestTrackMS || details.PositionMS == nil {
			details.DurationMS, details.PositionMS = nil, nil
		} else {
			position := min(*details.DurationMS, max(0, *details.PositionMS))
			details.PositionMS = &position
		}
		if details.Title == "" {
			details = nil
		}
	}
	var artwork accompanimentArtwork
	var artworkID string
	previous := voice.Accompaniment
	if report.Artwork != nil {
		artwork.IconPNG = playbackImage(report.Artwork.IconPNG, "png", 1536, 32)
		if details != nil {
			artwork.CoverJPEG = playbackImage(report.Artwork.CoverJPEG, "jpeg", 2560, 96)
		}
	} else if previous != nil && previous.TrackID == report.TrackID {
		artwork = previous.artwork
		if details == nil || previous.Details == nil || details.Title != previous.Details.Title || details.Artist != previous.Details.Artist {
			artwork.CoverJPEG = ""
		}
	}
	if artwork != (accompanimentArtwork{}) {
		if previous != nil && artwork == previous.artwork {
			artworkID = previous.ArtworkID
		} else {
			hash := sha256.Sum256([]byte(artwork.IconPNG + ":" + artwork.CoverJPEG))
			artworkID = hex.EncodeToString(hash[:16])
		}
	}
	if details == nil && artworkID == "" {
		if previous != nil && previous.TrackID == report.TrackID {
			voice.Accompaniment = nil
		}
	} else {
		voice.Accompaniment = &accompanimentReport{
			accompanimentPresence: accompanimentPresence{TrackID: report.TrackID, Details: details, ArtworkID: artworkID},
			artwork:               artwork, received: time.Now(),
		}
	}
	response(w, http.StatusOK, map[string]bool{"ok": true})
}

func playbackImage(encoded, format string, maxBytes, maxDimension int) string {
	if encoded == "" || len(encoded) > base64.StdEncoding.EncodedLen(maxBytes) {
		return ""
	}
	blob, err := base64.StdEncoding.Strict().DecodeString(encoded)
	if err != nil || len(blob) > maxBytes {
		return ""
	}
	config, kind, err := image.DecodeConfig(bytes.NewReader(blob))
	if err != nil || kind != format || config.Width <= 0 || config.Height <= 0 ||
		config.Width > maxDimension || config.Height > maxDimension {
		return ""
	}
	return encoded
}

func (s *service) readAccompanimentArtwork(w http.ResponseWriter, r *http.Request, key tokenKey) {
	var request struct {
		ChannelID string `json:"channelId"`
		MemberID  string `json:"memberId"`
		TrackID   string `json:"trackId"`
		ArtworkID string `json:"artworkId"`
	}
	if !readBody(w, r, &request) {
		return
	}
	room, ok := s.connectedRoom(w, r, key, request.ChannelID, false)
	if !ok {
		return
	}
	defer s.mu.Unlock()
	if s.rules(request.ChannelID, room.account.ID).Listen != 0 {
		failure(w, http.StatusForbidden, "voice_required")
		return
	}
	source := s.leases[request.MemberID]
	if source != nil && source.Cancel != nil && source.Room == room.lease.Room {
		for _, member := range room.active {
			if member.ID != source.Identity || !member.Music || member.musicTrackID != request.TrackID {
				continue
			}
			report := source.Accompaniment
			if reported := report.snapshot(request.TrackID, time.Now()); reported != nil &&
				reported.ArtworkID != "" && reported.ArtworkID == request.ArtworkID {
				response(w, http.StatusOK, report.artwork)
				return
			}
		}
	}
	failure(w, http.StatusNotFound, "not_found")
}

func playbackText(value string, limit int) string {
	value = strings.TrimSpace(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, value))
	runes := []rune(value)
	if len(runes) > limit {
		value = string(runes[:limit])
	}
	return value
}

func (p *accompanimentReport) snapshot(trackID string, now time.Time) *accompanimentPresence {
	if p == nil || p.TrackID != trackID || now.Sub(p.received) >= accompanimentTTL {
		return nil
	}
	result := p.accompanimentPresence
	if result.Details == nil {
		return &result
	}
	details := *result.Details
	d := &details
	if d.Playing != nil && *d.Playing && d.DurationMS != nil && d.PositionMS != nil {
		rate := 1.0
		if d.Rate != nil {
			rate = *d.Rate
		}
		position := min(*d.DurationMS, *d.PositionMS+int64(float64(now.Sub(p.received).Milliseconds())*rate))
		d.PositionMS = &position
	}
	result.Details = d
	return &result
}
