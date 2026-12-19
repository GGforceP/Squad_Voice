package main

import (
	"embed"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	bolt "go.etcd.io/bbolt"
)

//go:embed web/*
var consoleWeb embed.FS

type entry struct {
	At       int64  `json:"at"`
	Actor    string `json:"actor"`
	Category string `json:"category"`
	Text     string `json:"text"`
}
type consoleConfig struct {
	Draft *deploymentPlan `json:"draft,omitempty"`
	Owner string          `json:"owner"`

	Quota    uint64        `json:"quota"`
	Updates  bool          `json:"updates"`
	Active   string        `json:"active"`
	Previous string        `json:"previous"`
	Revision uint64        `json:"revision"`
	History  []entry       `json:"history"`
	Packages []packageMeta `json:"packages"`
}

func (c *consoleConfig) record(category, text string) {
	c.Revision++
	c.History = append([]entry{{time.Now().UnixMilli(), c.Owner, category, text}}, c.History...)
	if len(c.History) > 250 {
		c.History = c.History[:250]
	}
}

type publicMember struct {
	memberIdentity
	Enabled bool     `json:"enabled"`
	Managed []string `json:"managed"`
}

func (a *panel) used() uint64 {
	var result uint64
	_ = a.chat.db.View(func(tx *bolt.Tx) error { result = seqValue(tx.Bucket(metaBucket).Get(bytesKey)); return nil })
	return result
}
func (a *panel) snapshot() any {
	items := []publicMember{}
	for _, u := range a.state.Accounts {
		it := publicMember{a.identity(u), u.Enabled, []string{}}
		if it.Role == roleMember {
			it.Managed = a.managedChannels(u)
			if len(it.Managed) > 0 {
				it.Role = roleChannel
			}
		}
		items = append(items, it)
	}
	order := map[role]int{roleOwner: 0, roleRecursive: 1, roleChannel: 2, roleMember: 3}
	slices.SortFunc(items, func(x, y publicMember) int {
		if x.Role != y.Role {
			return order[x.Role] - order[y.Role]
		}
		return strings.Compare(x.Username, y.Username)
	})
	return map[string]any{"config": a.state.Console, "workspace": a.state.Workspace, "members": items, "channels": a.channels(), "groups": a.groups(), "host": a.host, "ipv4": a.ip, "deployment": a.deployment(), "used": a.used(), "hasKey": a.pub != nil}
}
func reject(w http.ResponseWriter, n int, msg string) {
	response(w, n, map[string]string{"error": msg})
}

type change struct {
	Plan                                                                                  *deploymentPlan
	Action, Username, NewUsername, Name, Bio, Password, Current, ID, GroupID, Description string
	Role                                                                                  role
	Managed                                                                               []string
	Capacity                                                                              int
	Quota                                                                                 *uint64
	Enabled                                                                               *bool
	Confirm                                                                               bool
}

func localized(e error) string {
	if msg, ok := map[string]string{passwordRequirements: "密码须为 9–128 个字符，至少包含大写、小写、数字、符号中的两类。", "invalid new username": "登录账号格式不正确", "new username is already in use": "登录账号已被占用", "account already exists": "该登录账号已存在", "entry does not exist": "记录已不存在，请刷新", "display name must contain 1–64 characters": "显示名长度应为 1–64 个字符", "at most 30 channels are supported": "子频道数量不能超过 30 个", "invalid channel or capacity (1–5)": "请检查频道名称、简介和人数上限", "workspace name must contain 1–64 characters": "工作区名称不能为空", "invalid channel group": "请输入有效的大频道名称", "unknown parent group": "未找到所属大频道", "missing channel": "请至少选择一个管理频道", "unknown channel": "找不到管理范围中的频道", "invalid role": "角色无效"}[e.Error()]; ok {
		return msg
	}
	if strings.ContainsAny(e.Error(), "\\/") {
		return "操作失败，请检查服务器文件和权限"
	}
	return "操作失败，请检查配置、账号权限和存储状态"
}

// Keep revision, audit and the associated mutation in the same atomic state.json commit.
func (a *panel) runAdmin(cmd command, cat, txt string) error {
	old := a.state.Console
	c := *old
	c.record(cat, txt)
	a.viaPanel = true
	defer func() { a.viaPanel = false }()
	a.state.Console = &c
	if _, err := a.admin(cmd); err != nil {
		a.state.Console = old
		return err
	}
	return nil
}
func (a *panel) saveConfig(c consoleConfig, cat, txt string) error {
	st := a.state.copy()
	c.record(cat, txt)
	st.Console = &c
	return a.commit(st)
}
func (a *panel) apply(in change) error {
	cfg := *a.state.Console
	name := strings.TrimSpace(in.Name)
	userName := strings.ToLower(strings.TrimSpace(in.Username))
	u, exists := a.state.Accounts[userName]
	cmd := command{Action: in.Action, Username: userName}
	if strings.HasPrefix(in.Action, "account.") {
		if !accountName.MatchString(userName) {
			return errors.New("登录名限 3–32 位字母、数字、点、下划线或短横线，以字母或数字开头")
		}
		if in.Action != "account.add" && !exists {
			return errMissing
		}
		if userName == a.ownerName && in.Action != "account.edit" {
			return errors.New("总管理账号受保护")
		}
	}
	switch in.Action {
	case "account.add", "account.edit":
		cmd.Name = &name
		cmd.Bio = &in.Bio
		cmd.Password = in.Password
		cmd.NewUsername = strings.ToLower(strings.TrimSpace(in.NewUsername))
		cmd.setAccess = userName != a.ownerName
		cmd.accessRole = in.Role
		cmd.managed = in.Managed
		if userName == a.ownerName && (in.Role != roleOwner || cmd.NewUsername != "" && cmd.NewUsername != userName || in.Password != "") {
			return errors.New("总管理的登录名和权限已锁定")
		}
		cmd.changePass = in.Action == "account.edit" && in.Password != ""
		verb := "更新成员"
		if in.Action == "account.add" {
			verb = "新增成员"
		}
		if cmd.changePass {
			verb = "更新资料并重置密码"
		}
		return a.runAdmin(cmd, "member", verb+"「"+name+"」")
	case "account.enable", "account.disable", "account.delete", "account.passwd":
		if in.Action == "account.delete" && !in.Confirm {
			return errors.New("请确认删除")
		}
		cmd.Password = in.Password
		return a.runAdmin(cmd, "member", map[string]string{"account.enable": "启用成员", "account.disable": "停用成员", "account.delete": "删除成员", "account.passwd": "重置成员密码"}[in.Action]+"「"+u.Name+"」")
	case "owner.password":
		if !a.attempt("console-password", 5, time.Now()) {
			return errors.New("请稍后再试")
		}
		owner := a.state.Accounts[a.ownerName]
		if !checkPassword(owner.Password, in.Current) || !validPassword(in.Password) || in.Password == in.Current {
			return errors.New("原密码不正确，或新密码未满足要求")
		}
		owner.Password = hashPassword(in.Password)

		cfg.record("system", "更改总管理密码")
		st := a.state.copy()
		st.Accounts[owner.Username] = owner
		st.Console = &cfg
		if err := a.commit(st); err != nil {
			return err
		}
		delete(a.attempts, "console-password")
		a.remove(a.revoke(owner.ID))
		clear(a.sessionsWeb)
		return nil
	case "channel.set", "channel.delete":
		prev, ok := a.state.Channels[in.ID]
		if in.ID != "" && !ok {
			return errMissing
		}
		if in.Action == "channel.delete" && (!ok || !in.Confirm) {
			return errors.New("请确认删除频道")
		}
		verb := "编辑子频道"
		if in.ID == "" {
			in.ID = "r_" + strings.ToLower(randomToken(10))
			verb = "创建子频道"
		}
		if in.Action == "channel.delete" {
			name = prev.Name
			verb = "删除子频道"
		}
		cmd.Channel = &channel{ID: in.ID, Name: name, GroupID: in.GroupID, Capacity: in.Capacity, Description: in.Description}
		return a.runAdmin(cmd, "channel", verb+"「"+name+"」")
	case "group.set", "group.delete":
		prev, ok := a.state.Groups[in.ID]
		if in.ID != "" && !ok {
			return errMissing
		}
		if in.Action == "group.delete" && (!in.Confirm || !ok) {
			return errors.New("请确认删除大频道")
		}
		verb := "编辑大频道"
		if in.ID == "" {
			in.ID = "g_" + strings.ToLower(randomToken(10))
			verb = "新建大频道"
		}
		if in.Action == "group.delete" {
			name = prev.Name
			verb = "删除大频道及下属频道"
		}
		cmd.Group = &channelGroup{ID: in.ID, Name: name}
		return a.runAdmin(cmd, "channel", verb+"「"+name+"」")
	case "deployment.save":
		return a.savePlan(in.Plan)
	case "settings":
		if in.Quota == nil || *in.Quota > 8796093022207 || in.Enabled == nil || !validText(name, 64, false) {
			return errors.New("请检查工作区名称及图片配额")
		}
		a.chat.mu.Lock()
		defer a.chat.mu.Unlock()
		if *in.Quota<<20 < a.used() {
			return errors.New("新配额小于已用空间。为保护现有图片，请先释放空间。")
		}
		if *in.Enabled && !cfg.Updates {
			if err := a.checkActive(); err != nil {
				return err
			}
		}
		st := a.state.copy()
		if group, ok := st.Groups[defaultGroupID]; ok && group.Name == st.Workspace {
			group.Name = name
			st.Groups[defaultGroupID] = group
		}
		st.Workspace = name
		cfg.Quota = *in.Quota
		cfg.Updates = *in.Enabled
		cfg.record("system", fmt.Sprintf("保存工作区设置 · 图片配额 %d MiB · 更新分发%s", cfg.Quota, map[bool]string{true: "开启", false: "关闭"}[cfg.Updates]))
		st.Console = &cfg
		if err := a.commit(st); err != nil {
			return err
		}
		a.chat.quota = cfg.Quota << 20
		return nil
	case "release.switch", "release.toggle", "release.delete":
		return a.manageRelease(in)
	default:
		return errors.New("不支持此操作")
	}
}
