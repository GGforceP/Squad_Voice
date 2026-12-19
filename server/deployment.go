package main

import (
	"errors"
	"net"
	"os"
	"regexp"
	"strings"
)

// A deployment plan is only a draft. The console never runs Compose, changes
// the local environment, or talks to a registry or a certificate authority.
type deploymentPlan struct {
	Profile string `json:"profile"`
	Prefix  string `json:"prefix"`
	Tag     string `json:"tag"`
}

var repoPattern = regexp.MustCompile(`^[a-z0-9]+(?:[._-][a-z0-9]+)*(?::[0-9]{1,5})?(?:/[a-z0-9]+(?:[._-][a-z0-9]+)*)*$`)
var tagPattern = regexp.MustCompile(`^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$`)

func (p deploymentPlan) validate(host string) error {
	if p.Profile != "shortlived" && p.Profile != "tlsserver" {
		return errors.New("请选择有效证书方案")
	}
	if net.ParseIP(host) != nil && p.Profile != "shortlived" {
		return errors.New("使用 IP 接入需要短期证书")
	}
	if len(p.Prefix) > 220 || !repoPattern.MatchString(p.Prefix) || strings.HasSuffix(p.Prefix, "/") {
		return errors.New("镜像前缀应为小写仓库路径，不含协议、账号密码、变量或末尾斜杠")
	}
	if !tagPattern.MatchString(p.Tag) {
		return errors.New("标签限 1–128 个字母、数字、点、下划线或连字符，不能以点或连字符开头")
	}
	return nil
}

func (a *panel) deployment() deploymentPlan {
	return deploymentPlan{ifempty(os.Getenv("SQUADVOICE_ACME_PROFILE"), "shortlived"), ifempty(os.Getenv("SQUADVOICE_IMAGE_PREFIX"), "squadvoice"), ifempty(os.Getenv("SQUADVOICE_IMAGE_TAG"), "local")}
}
func (a *panel) savePlan(p *deploymentPlan) error {
	c := *a.state.Console
	if p == nil || *p == a.deployment() {
		c.Draft = nil
		return a.saveConfig(c, "system", "还原部署参数草稿")
	}
	if err := p.validate(a.host); err != nil {
		return err
	}
	c.Draft = p
	return a.saveConfig(c, "system", "保存部署草稿 · 未应用")
}
