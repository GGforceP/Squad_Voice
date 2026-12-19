package main

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

type packageMeta struct {
	release
	ID    string `json:"id"`
	Added int64  `json:"added"`
}

func (a *panel) pathFor(id string) string { return filepath.Join(a.dir, "packages", id) }
func (a *panel) verify(id string) (release, error) {
	var zero release
	if !channelID.MatchString(id) || a.pub == nil {
		return zero, errors.New("请先为服务端实例配置发布公钥")
	}
	root, err := os.OpenRoot(a.pathFor(id))
	if err != nil {
		return zero, errors.New("找不到分发文件")
	}
	defer root.Close()
	src := releaseSource{root: root, key: a.pub}
	_, info, err := src.latest()
	if err != nil {
		return zero, errors.New("清单无效或签名与此实例的发布公钥不一致")
	}
	f, err := root.Open(info.File)
	if err != nil {
		return zero, errors.New("安装包文件名与签名清单不匹配")
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(h, io.LimitReader(f, installerLimit+1))
	if err != nil || n != info.Size || fmt.Sprintf("%x", h.Sum(nil)) != info.SHA256 {
		return zero, errors.New("安装包大小或 SHA-256 与清单不符")
	}
	return info, nil
}

func (a *panel) addPackage(id string) error {
	info, err := a.verify(id)
	if err != nil {
		return err
	}
	cfg := *a.state.Console
	for _, p := range cfg.Packages {
		if p.Version == info.Version {
			return errors.New("此版本已存在，可直接切换或先移除未使用版本")
		}
	}
	if len(cfg.Packages) >= 30 {
		return errors.New("服务端最多保留 30 个版本，请先移除未用版本")
	}
	cfg.Packages = append([]packageMeta{{info, id, time.Now().UnixMilli()}}, cfg.Packages...)
	return a.saveConfig(cfg, "release", "导入并验证客户端 v"+info.Version)
}
func (a *panel) upload(w http.ResponseWriter, r *http.Request, key tokenKey) error {
	if a.pub == nil {
		return errors.New("未配置发布公钥")
	}
	r.Body = http.MaxBytesReader(w, r.Body, installerLimit+32768)
	reader, err := r.MultipartReader()
	if err != nil {
		return errors.New("请选择安装包和签名清单")
	}
	id := "pkg_" + strings.ToLower(randomToken(16))
	dir := a.pathFor(id)
	if err = os.MkdirAll(filepath.Dir(dir), 0700); err != nil {
		return err
	}
	if err = os.Mkdir(dir, 0700); err != nil {
		return err
	}
	done := false
	defer func() {
		if !done {
			_ = os.RemoveAll(dir)
		}
	}()
	var count int
	for {
		part, e := reader.NextPart()
		if e == io.EOF {
			break
		}
		if e != nil || count >= 2 {
			return errors.New("请上传一组文件，安装包不超过 32 MiB")
		}
		name := part.FileName()
		size := int64(8192)
		switch part.FormName() {
		case "manifest":
			if name != "release.json" {
				return errors.New("清单文件须为 release.json")
			}
		case "installer":
			ver := strings.TrimSuffix(strings.TrimPrefix(name, "SquadVoice-"), "-x64.exe")
			if !releaseVersion.MatchString(ver) || name != "SquadVoice-"+ver+"-x64.exe" {
				return errors.New("安装包应命名为 SquadVoice-版本号-x64.exe")
			}
			size = installerLimit
		default:
			return errors.New("只接受安装包与清单")
		}
		f, e := os.OpenFile(filepath.Join(dir, name), os.O_EXCL|os.O_CREATE|os.O_WRONLY, 0600)
		if e != nil {
			return errors.New("无法写入或文件重复")
		}
		n, e := io.Copy(f, io.LimitReader(part, size+1))
		syncErr := f.Sync()
		closeErr := f.Close()
		if n == 0 || n > size || e != nil || syncErr != nil || closeErr != nil {
			return errors.New("文件为空、超过限制或写入失败")
		}
		count++
	}
	if count != 2 {
		return errors.New("缺少安装包或签名清单")
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.authorized(key) || !a.current(r) {
		return errors.New("会话或数据已变更，请刷新后重新上传")
	}
	err = a.addPackage(id)
	done = err == nil
	return err
}
func (a *panel) manageRelease(in change) error {
	c := *a.state.Console
	switch in.Action {
	case "release.toggle":
		if in.Enabled == nil {
			return errors.New("缺少更新状态")
		}
		if *in.Enabled {
			if err := a.checkActive(); err != nil {
				return err
			}
		}
		c.Updates = *in.Enabled
		return a.saveConfig(c, "release", map[bool]string{true: "开启客户端更新", false: "暂停客户端更新"}[c.Updates])
	}
	i := slices.IndexFunc(c.Packages, func(p packageMeta) bool { return p.ID == in.ID })
	if i < 0 {
		return errMissing
	}
	p := c.Packages[i]
	if in.ID == c.Active {
		return errors.New("当前使用中的版本不可操作")
	}
	if !in.Confirm {
		return errors.New("请确认操作")
	}
	if in.Action == "release.delete" {
		if in.ID == c.Previous {
			return errors.New("保留上次版本以便回滚")
		}
		c.Packages = slices.Delete(slices.Clone(c.Packages), i, i+1)
		if err := a.saveConfig(c, "release", "移除客户端 v"+p.Version); err != nil {
			return err
		}
		if strings.HasPrefix(p.ID, "pkg_") && channelID.MatchString(p.ID) {
			_ = os.RemoveAll(a.pathFor(p.ID))
		}
		return nil
	}
	info, err := a.verify(in.ID)
	if err != nil || info != p.release {
		return errors.New("复检失败，未切换版本")
	}
	c.Previous, c.Active = c.Active, p.ID
	return a.saveConfig(c, "release", "切换客户端至 v"+info.Version)
}
func (a *panel) checkActive() error {
	c := a.state.Console
	if c.Active == "" {
		return errors.New("请先选择已验签的客户端安装包")
	}
	info, err := a.verify(c.Active)
	if err != nil {
		return err
	}
	for _, p := range c.Packages {
		if p.ID == c.Active && p.release == info {
			return nil
		}
	}
	return errors.New("当前指针与服务端清单不一致")
}
func (a *panel) probe(w http.ResponseWriter) {
	c := a.state.Console
	if !c.Updates {
		response(w, 200, map[string]any{"paused": true})
		return
	}
	info, err := a.verify(c.Active)
	if err != nil {
		reject(w, 400, "未通过文件与签名复检")
		return
	}
	for _, p := range c.Packages {
		if p.ID == c.Active && p.release == info {
			response(w, 200, info)
			return
		}
	}
	reject(w, 400, "当前指针与服务端清单不一致")
}
