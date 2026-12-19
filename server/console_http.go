package main

import (
	"crypto/rsa"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type panel struct {
	*service
	dir, host, ip string
	assets        http.Handler
	sessionsWeb   map[tokenKey]time.Time
	pub           *rsa.PublicKey
	viaPanel      bool
	uploadSlot    chan struct{}
}

const sidName = "__Secure-sv_admin"

func ifempty(s, v string) string {
	if s == "" {
		return v
	}
	return s
}
func changedOwner(x, y account) bool {
	return x.ID != y.ID || x.Enabled != y.Enabled || x.Password != y.Password
}
func (a *panel) authorized(k tokenKey) bool {
	owner, exists := a.state.Accounts[a.ownerName]
	return exists && owner.Enabled && a.globalRole(owner) == roleOwner && a.sessionsWeb[k].After(time.Now())
}
func (a *panel) current(r *http.Request) bool {
	return r.Header.Get("X-Revision") == strconv.FormatUint(a.state.Console.Revision, 10)
}
func (s *service) attachConsole(host, dir, publicKey string) error {
	// Do not create an account. The owner must be provisioned through the existing CLI.
	if s.ownerName == "" && s.state.Console == nil {
		return nil
	}
	files, err := fs.Sub(consoleWeb, "web")
	if err != nil {
		return err
	}
	a := &panel{service: s, dir: dir, host: strings.ToLower(host), ip: os.Getenv("SQUADVOICE_PUBLIC_IPV4"), assets: http.StripPrefix("/admin", http.FileServer(http.FS(files))), sessionsWeb: map[tokenKey]time.Time{}, uploadSlot: make(chan struct{}, 1)}
	if _, err := os.Stat(publicKey); err == nil {
		key, err := openReleaseSource(dir, publicKey)
		if err != nil {
			return err
		}
		a.pub = key.key
		key.root.Close()
	} else if !os.IsNotExist(err) {
		return err
	}
	if s.state.Console == nil {
		c := consoleConfig{Owner: s.ownerName, Quota: s.chat.quota >> 20, Packages: []packageMeta{}}
		if s.updates != nil {
			pkg, err := a.copyMounted(s.updates)
			if err != nil && !errors.Is(err, os.ErrNotExist) {
				return err
			}
			if err == nil {
				c.Active = pkg.ID
				c.Updates = true
				c.Packages = []packageMeta{pkg}
			}
		}
		if err := a.saveConfig(c, "system", "初始化控制台并保留现有账号和频道"); err != nil {
			return err
		}
	} else if s.state.Console.Owner != s.ownerName {
		cfg := *s.state.Console
		cfg.Owner = s.ownerName
		if err := a.saveConfig(cfg, "system", "部署指定的管理账号已变更"); err != nil {
			return err
		}
	}
	if s.state.Console.Updates && a.checkActive() != nil {
		cfg := *s.state.Console
		cfg.Updates = false
		if err := a.saveConfig(cfg, "release", "当前版本复检失败，已暂停更新分发"); err != nil {
			return err
		}
	}
	s.console = a
	return nil
}

func (a *panel) copyMounted(src *releaseSource) (packageMeta, error) {
	var empty packageMeta
	_, info, err := src.latest()
	if err != nil {
		return empty, err
	}
	id := "pkg_" + strings.ToLower(randomToken(16))
	dir := a.pathFor(id)
	if err := os.MkdirAll(filepath.Dir(dir), 0700); err != nil {
		return empty, err
	}
	if err := os.Mkdir(dir, 0700); err != nil {
		return empty, err
	}
	ok := false
	defer func() {
		if !ok {
			_ = os.RemoveAll(dir)
		}
	}()
	for _, f := range []struct {
		name  string
		limit int64
	}{{"release.json", 8192}, {info.File, installerLimit}} {
		in, err := src.root.Open(f.name)
		if err != nil {
			return empty, errors.New("missing distribution file")
		}
		defer in.Close()
		out, err := os.OpenFile(filepath.Join(dir, f.name), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return empty, err
		}
		n, e := io.Copy(out, io.LimitReader(in, f.limit+1))
		flushed := out.Sync()
		closed := out.Close()
		if e != nil || flushed != nil || closed != nil || n > f.limit {
			return empty, errors.New("distribution copy failed")
		}
	}
	got, err := a.verify(id)
	if err != nil || got != info {
		return empty, errors.New("invalid existing signed distribution")
	}
	ok = true
	return packageMeta{info, id, time.Now().UnixMilli()}, nil
}

func (s *service) updatesEnabled() bool {
	if s.console == nil {
		return s.updates != nil
	}
	return s.state.Console.Updates
}

// Caller holds the service lock. Each request owns its root handle across switches.
func (s *service) delivery() (*releaseSource, *release, error) {
	if s.console == nil {
		return s.updates, nil, nil
	}
	if !s.updatesEnabled() {
		return nil, nil, nil
	}
	cfg := s.state.Console
	for _, p := range cfg.Packages {
		if p.ID == cfg.Active && channelID.MatchString(p.ID) && s.console.pub != nil {
			root, err := os.OpenRoot(s.console.pathFor(p.ID))
			if err != nil {
				return nil, nil, err
			}
			return &releaseSource{root: root, key: s.console.pub}, &p.release, nil
		}
	}
	return nil, nil, errors.New("active release unavailable")
}

func cookie(token string, seconds int) *http.Cookie {
	return &http.Cookie{Name: sidName, Value: token, Path: "/admin/api/", MaxAge: seconds, HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode}
}

// Called only after the trusted socket peer has passed the existing country check.
func (a *panel) serve(w http.ResponseWriter, r *http.Request, ip netip.Addr) {
	h := strings.TrimSuffix(strings.ToLower(r.Host), ":443")
	if h != a.host || a.ownerName == "" {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'; connect-src 'self'")
	w.Header().Set("Referrer-Policy", "same-origin")
	w.Header().Set("X-Frame-Options", "DENY")
	if r.URL.Path == "/" || r.URL.Path == "/admin" {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.NotFound(w, r)
			return
		}
		http.Redirect(w, r, "/admin/", http.StatusFound)
		return
	}
	if !strings.HasPrefix(r.URL.Path, "/admin/api/") {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.NotFound(w, r)
			return
		}
		a.assets.ServeHTTP(w, r)
		return
	}
	if r.Method != "POST" || r.Header.Get("Origin") != "https://"+a.host || r.Header.Get("X-SV-Console") != "1" || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
		reject(w, 403, "请从管理网页发起请求")
		return
	}
	action := strings.TrimPrefix(r.URL.Path, "/admin/api/")
	key := tokenKey{}
	if c, err := r.Cookie(sidName); err == nil {
		key = digest(c.Value)
	}
	if action != "upload" {
		r.Body = http.MaxBytesReader(w, r.Body, 32768)
	}
	if action == "login" {
		a.signIn(w, r, ip, key)
		return
	}
	var in change
	if action == "change" && decode(r.Body, &in) != nil {
		reject(w, 400, "表单格式错误")
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if action == "start" {
		response(w, 200, map[string]bool{"loggedIn": a.authorized(key)})
		return
	}
	if !a.authorized(key) {
		reject(w, 401, "请重新登录总管理账号")
		return
	}
	switch action {
	case "logout":
		delete(a.sessionsWeb, key)
		http.SetCookie(w, cookie("", -1))
		response(w, 200, map[string]bool{"ok": true})
		return
	case "state":
		response(w, 200, a.snapshot())
		return
	case "probe":
		a.probe(w)
		return
	case "upload", "change":
	default:
		reject(w, 404, "未知操作")
		return
	}
	if !a.current(r) {
		reject(w, 409, "数据已在别处变更，请刷新后重试")
		return
	}
	var err error
	if action == "upload" {
		select {
		case a.uploadSlot <- struct{}{}:
		default:
			reject(w, 429, "已有安装包正在上传")
			return
		}
		defer func() { <-a.uploadSlot }()
		_ = http.NewResponseController(w).SetReadDeadline(time.Now().Add(5 * time.Minute))
		func() { a.mu.Unlock(); defer a.mu.Lock(); err = a.upload(w, r, key) }()
		if !a.authorized(key) {
			reject(w, 401, "会话已失效")
			return
		}
	} else {
		err = a.apply(in)
	}
	if err != nil {
		reject(w, 400, localized(err))
		return
	}
	if in.Action == "owner.password" {
		http.SetCookie(w, cookie("", -1))
	}
	response(w, 200, a.snapshot())
}

func (a *panel) signIn(w http.ResponseWriter, r *http.Request, ip netip.Addr, key tokenKey) {
	var in struct{ Username, Password string }
	if decode(r.Body, &in) != nil || len(in.Password) > 512 || len(in.Username) > 128 {
		reject(w, 400, "登录信息无效")
		return
	}
	a.mu.Lock()
	now := time.Now()
	if !a.attempt("console:"+ip.String(), 12, now) || !a.attempt("console-login", 100, now) {
		a.mu.Unlock()
		reject(w, 429, "尝试次数过多，请稍后重试")
		return
	}
	u, exists := a.state.Accounts[a.ownerName]
	hash := a.dummyHash
	if exists {
		hash = u.Password
	}
	a.mu.Unlock()
	select {
	case a.hashSlots <- struct{}{}:
	default:
		reject(w, 429, "请稍后重试")
		return
	}
	valid := checkPassword(hash, in.Password)
	<-a.hashSlots
	a.mu.Lock()
	defer a.mu.Unlock()
	if !valid || !exists || !u.Enabled || changedOwner(u, a.state.Accounts[a.ownerName]) || strings.ToLower(strings.TrimSpace(in.Username)) != a.ownerName {
		reject(w, 401, "账号或密码错误，或没有总管理权限")
		return
	}
	delete(a.attempts, "console:"+ip.String())
	delete(a.sessionsWeb, key)
	for k, t := range a.sessionsWeb {
		if !t.After(now) {
			delete(a.sessionsWeb, k)
		}
	}
	token := randomToken(32)
	a.sessionsWeb[digest(token)] = now.Add(2 * time.Hour)
	http.SetCookie(w, cookie(token, 7200))
	response(w, 200, a.snapshot())
}
