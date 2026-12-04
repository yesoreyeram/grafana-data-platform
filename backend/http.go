package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"time"

	"github.com/grafana/grafana-plugin-sdk-go/data"
)

const (
	maxBytes = 256 * 1024
	maxRows  = 500
)

var (
	errBusy   = errors.New("query capacity reached")
	errDial   = errors.New("destination is outside the administrator policy")
	errRows   = errors.New("response must contain an array of flat rows matching the selected fields")
	fieldName = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]{0,63}$`)
)

type approvedEndpoint struct {
	url    string
	client *http.Client
	slots  chan struct{}
}

func newEndpoint(rawURL, rawIP string) (*approvedEndpoint, error) {
	target, err := url.Parse(rawURL)
	if err != nil || target.Hostname() == "" || target.Path == "" ||
		target.User != nil || target.RawQuery != "" || target.ForceQuery || target.Fragment != "" ||
		target.Opaque != "" || len(rawURL) > 1024 || (target.Scheme != "http" && target.Scheme != "https") {
		return nil, errDial
	}
	approved, err := netip.ParseAddr(rawIP)
	// IPv4 only. Explicit approval is needed even for local and private addresses.
	if err != nil || !approved.Is4() || approved.IsLinkLocalUnicast() ||
		(!approved.IsGlobalUnicast() && !approved.IsLoopback()) ||
		approved == netip.MustParseAddr("100.100.100.200") ||
		approved == netip.MustParseAddr("168.63.129.16") {
		return nil, errDial
	}
	// Plain HTTP is reserved for a private or loopback development mock.
	if target.Scheme == "http" && !approved.IsPrivate() && !approved.IsLoopback() {
		return nil, errDial
	}
	transport := &http.Transport{
		MaxResponseHeaderBytes: 16 * 1024,
		MaxIdleConnsPerHost:    4,
		IdleConnTimeout:        30 * time.Second,
		DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(address)
			if err != nil || host != target.Hostname() {
				return nil, errDial
			}
			if literal, err := netip.ParseAddr(host); err == nil {
				if literal != approved {
					return nil, errDial
				}
			} else {
				answers, err := net.DefaultResolver.LookupNetIP(ctx, "ip4", host)
				if err != nil || len(answers) == 0 {
					return nil, errDial
				}
				for _, answer := range answers {
					if answer.Unmap() != approved {
						return nil, errDial
					}
				}
			}
			// Dial the checked address directly, avoiding a second DNS resolution.
			return (&net.Dialer{}).DialContext(ctx, network, net.JoinHostPort(approved.String(), port))
		},
	}
	return &approvedEndpoint{
		url:   target.String(),
		slots: make(chan struct{}, 4),
		client: &http.Client{
			Transport:     transport,
			Timeout:       5 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}, nil
}

func (q queryModel) valid() bool {
	return q.TextField != q.NumberField && fieldName.MatchString(q.TextField) && fieldName.MatchString(q.NumberField)
}

func (e *approvedEndpoint) fetch(ctx context.Context, model queryModel) (*data.Frame, error) {
	select {
	case e.slots <- struct{}{}:
		defer func() { <-e.slots }()
	default:
		return nil, errBusy
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, e.url, nil)
	if err != nil {
		return nil, errDial
	}
	request.Header.Set("Accept", "application/json")
	response, err := e.client.Do(request)
	if err != nil {
		return nil, errors.New("approved HTTP request failed")
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, errors.New("approved endpoint did not return HTTP 200")
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, maxBytes+1))
	if err != nil || len(body) > maxBytes {
		return nil, errors.New("could not read response within the size limit")
	}
	return decodeRows(body, model)
}

func decodeRows(body []byte, model queryModel) (*data.Frame, error) {
	decoder := json.NewDecoder(bytes.NewReader(body))
	if token, err := decoder.Token(); err != nil || token != json.Delim('[') {
		return nil, errRows
	}

	names := []string{}
	values := []float64{}
	for decoder.More() {
		if token, err := decoder.Token(); err != nil || token != json.Delim('{') || len(names) == maxRows {
			return nil, errRows
		}
		fields := map[string]any{}
		for decoder.More() {
			key, keyErr := decoder.Token()
			name, isName := key.(string)
			value, valueErr := decoder.Token()
			_, nested := value.(json.Delim)
			_, duplicate := fields[name]
			if keyErr != nil || !isName || valueErr != nil || nested || duplicate || len(fields) == 64 {
				return nil, errRows
			}
			fields[name] = value
		}
		if token, err := decoder.Token(); err != nil || token != json.Delim('}') {
			return nil, errRows
		}
		name, textOK := fields[model.TextField].(string)
		value, numberOK := fields[model.NumberField].(float64)
		if !textOK || !numberOK {
			return nil, errRows
		}
		names = append(names, name)
		values = append(values, value)
	}
	if token, err := decoder.Token(); err != nil || token != json.Delim(']') {
		return nil, errRows
	}
	if _, err := decoder.Token(); err != io.EOF {
		return nil, errRows
	}
	return data.NewFrame("HTTP result",
		data.NewField(model.TextField, nil, names),
		data.NewField(model.NumberField, nil, values),
	), nil
}
