// Package policy enforces where the runtime may send requests. Checks run on
// the resolved IP address at dial time, so DNS rebinding cannot bypass them,
// and again on every redirect.
package policy

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

// ErrDenied is wrapped by every network policy violation.
var ErrDenied = errors.New("network policy violation")

func deniedf(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrDenied, fmt.Sprintf(format, args...))
}

// Network is an operator-controlled egress policy. Connector authors and
// dashboard users cannot change it.
type Network struct {
	// AllowHTTP permits plain-text http:// destinations.
	AllowHTTP bool
	// AllowPrivate permits loopback, private and link-local destinations.
	AllowPrivate bool
	// PrivateHosts lists host or host:port entries that may resolve to
	// private addresses even when AllowPrivate is false. Entries may start
	// with "*." to match subdomains.
	PrivateHosts []string
	// MaxRedirects bounds redirect chains (default 3).
	MaxRedirects int
	// Resolver is used for name resolution (default net.DefaultResolver).
	Resolver *net.Resolver
}

// Environment variable names for the operator policy. Grafana passes
// [plugin.<id>] settings to plugin processes as GF_PLUGIN_<KEY>.
const (
	EnvAllowHTTP    = "GF_PLUGIN_ALLOW_HTTP"
	EnvAllowPrivate = "GF_PLUGIN_ALLOW_PRIVATE_NETWORKS"
	EnvPrivateHosts = "GF_PLUGIN_ALLOWED_PRIVATE_HOSTS"
)

// FromEnv builds the operator policy from environment variables. Unset
// variables keep the secure defaults.
func FromEnv() Network {
	n := Network{MaxRedirects: 3}
	n.AllowHTTP, _ = strconv.ParseBool(os.Getenv(EnvAllowHTTP))
	n.AllowPrivate, _ = strconv.ParseBool(os.Getenv(EnvAllowPrivate))
	for _, h := range strings.FieldsFunc(os.Getenv(EnvPrivateHosts), func(r rune) bool { return r == ',' || r == ' ' }) {
		n.PrivateHosts = append(n.PrivateHosts, strings.ToLower(h))
	}
	return n
}

// Metadata endpoints are always blocked, even for allowlisted hosts.
var alwaysBlocked = []netip.Prefix{
	netip.MustParsePrefix("169.254.169.254/32"), // AWS, GCP, Azure, OpenStack
	netip.MustParsePrefix("169.254.170.2/32"),   // AWS ECS task metadata
	netip.MustParsePrefix("100.100.100.200/32"), // Alibaba Cloud
	netip.MustParsePrefix("fd00:ec2::254/128"),  // AWS IPv6 metadata
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("255.255.255.255/32"),
}

var privateRanges = []netip.Prefix{
	netip.MustParsePrefix("100.64.0.0/10"), // carrier-grade NAT
	netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("64:ff9b::/96"), // NAT64 can reach IPv4 internals
}

// CheckIP reports whether a resolved address may be contacted.
func (n Network) CheckIP(ip netip.Addr, privateAllowed bool) error {
	ip = ip.Unmap()
	for _, p := range alwaysBlocked {
		if p.Contains(ip) {
			return deniedf("destination %s is a blocked metadata or reserved address", ip)
		}
	}
	if ip.IsUnspecified() || ip.IsMulticast() || ip.IsInterfaceLocalMulticast() {
		return deniedf("destination %s is not a unicast address", ip)
	}
	if privateAllowed || n.AllowPrivate {
		return nil
	}
	private := ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast()
	for _, p := range privateRanges {
		private = private || p.Contains(ip)
	}
	if private {
		return deniedf("destination %s is a private or loopback address; an operator must allow it", ip)
	}
	return nil
}

// HostAllowedPrivate reports whether host (and port) is on the operator's
// private allowlist.
func (n Network) HostAllowedPrivate(host, port string) bool {
	host = strings.ToLower(strings.TrimSuffix(host, "."))
	for _, e := range n.PrivateHosts {
		eh, ep, err := net.SplitHostPort(e)
		if err != nil {
			eh, ep = e, ""
		}
		if ep != "" && ep != port {
			continue
		}
		if eh == host || (strings.HasPrefix(eh, "*.") && strings.HasSuffix(host, eh[1:])) {
			return true
		}
	}
	return false
}

// CheckURL validates a destination URL before any request is made.
func (n Network) CheckURL(u *url.URL) error {
	switch u.Scheme {
	case "https":
	case "http":
		if !n.AllowHTTP {
			return deniedf("plain http is not allowed; use https or ask an operator to allow http")
		}
	default:
		return deniedf("unsupported scheme %q", u.Scheme)
	}
	if u.User != nil {
		return deniedf("URLs must not contain credentials")
	}
	if u.Hostname() == "" {
		return deniedf("URL has no host")
	}
	if ip, err := netip.ParseAddr(u.Hostname()); err == nil {
		return n.CheckIP(ip, n.HostAllowedPrivate(u.Hostname(), Port(u)))
	}
	return nil
}

// Port returns the explicit or default port of a URL.
func Port(u *url.URL) string {
	if p := u.Port(); p != "" {
		return p
	}
	if u.Scheme == "http" {
		return "80"
	}
	return "443"
}

// DialContext resolves the host, checks every candidate address and dials
// only an approved address, so the checked IP is the connected IP.
func (n Network) DialContext(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, err
	}
	privateAllowed := n.HostAllowedPrivate(host, port)
	resolver := n.Resolver
	if resolver == nil {
		resolver = net.DefaultResolver
	}
	var addrs []netip.Addr
	if ip, err := netip.ParseAddr(host); err == nil {
		addrs = []netip.Addr{ip}
	} else {
		addrs, err = resolver.LookupNetIP(ctx, "ip", host)
		if err != nil {
			return nil, err
		}
	}
	var lastErr error = deniedf("no addresses for %s", host)
	dialer := &net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}
	for _, ip := range addrs {
		if err := n.CheckIP(ip, privateAllowed); err != nil {
			lastErr = err
			continue
		}
		conn, err := dialer.DialContext(ctx, network, net.JoinHostPort(ip.Unmap().String(), port))
		if err == nil {
			return conn, nil
		}
		lastErr = err
	}
	return nil, lastErr
}
