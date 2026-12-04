// Package execution is the Grafana-independent declarative runtime. It turns
// a validated connector, a connection and an invocation into typed records.
package execution

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/url"

	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/policy"
)

// Category is a stable, user-facing error class.
type Category string

// Error categories (design §13.8).
const (
	CategoryConfiguration  Category = "configuration"
	CategoryValidation     Category = "validation"
	CategoryAuthentication Category = "authentication"
	CategoryAuthorization  Category = "authorization"
	CategoryNetworkPolicy  Category = "network_policy"
	CategoryTransport      Category = "transport"
	CategoryTimeout        Category = "timeout"
	CategoryCanceled       Category = "canceled"
	CategoryRateLimit      Category = "rate_limit"
	CategoryUpstream       Category = "upstream"
	CategoryParsing        Category = "parsing"
	CategoryContract       Category = "contract"
	CategoryResourceLimit  Category = "resource_limit"
	CategoryInternal       Category = "internal"
)

// Error is a sanitized execution error. Message never contains credentials,
// authorization headers or response bodies.
type Error struct {
	Category Category `json:"category"`
	Message  string   `json:"message"`
	Status   int      `json:"status,omitempty"`
	Details  []string `json:"details,omitempty"`

	retryAfter string // the upstream Retry-After header, if any
}

func (e *Error) Error() string {
	if e.Status != 0 {
		return fmt.Sprintf("%s error (HTTP %d): %s", e.Category, e.Status, e.Message)
	}
	return fmt.Sprintf("%s error: %s", e.Category, e.Message)
}

// IsUserError reports whether the error is caused by input, configuration or
// the upstream system rather than the runtime itself.
func (e *Error) IsUserError() bool {
	return e.Category != CategoryInternal
}

func newError(cat Category, format string, args ...any) *Error {
	return &Error{Category: cat, Message: fmt.Sprintf(format, args...)}
}

// AsError converts any error into a sanitized *Error.
func AsError(err error) *Error {
	if err == nil {
		return nil
	}
	var e *Error
	if errors.As(err, &e) {
		return e
	}
	return classifyTransport(err)
}

func classifyTransport(err error) *Error {
	switch {
	case errors.Is(err, policy.ErrDenied):
		// Unwrap url.Error so the full URL is not echoed.
		var ue *url.Error
		if errors.As(err, &ue) {
			err = ue.Err
		}
		return &Error{Category: CategoryNetworkPolicy, Message: err.Error()}
	case errors.Is(err, context.DeadlineExceeded):
		return &Error{Category: CategoryTimeout, Message: "execution deadline exceeded"}
	case errors.Is(err, context.Canceled):
		return &Error{Category: CategoryCanceled, Message: "execution was canceled"}
	}
	var ue *url.Error
	if errors.As(err, &ue) {
		if ue.Timeout() {
			return &Error{Category: CategoryTimeout, Message: "request timed out"}
		}
		err = ue.Err
	}
	var dnsErr *net.DNSError
	if errors.As(err, &dnsErr) {
		return &Error{Category: CategoryTransport, Message: fmt.Sprintf("could not resolve host %q", dnsErr.Name)}
	}
	var opErr *net.OpError
	if errors.As(err, &opErr) {
		return &Error{Category: CategoryTransport, Message: fmt.Sprintf("connection failed: %s", opErr.Err)}
	}
	return &Error{Category: CategoryTransport, Message: err.Error()}
}

func classifyStatus(status int, retryAfter string) *Error {
	switch {
	case status == 401:
		return &Error{Category: CategoryAuthentication, Status: status, Message: "the upstream API rejected the credentials; check the connection's secrets"}
	case status == 403:
		return &Error{Category: CategoryAuthorization, Status: status, Message: "the credentials are not permitted to perform this operation"}
	case status == 404:
		return &Error{Category: CategoryUpstream, Status: status, Message: "the requested resource was not found"}
	case status == 429:
		msg := "the upstream API rate limit was exceeded"
		if retryAfter != "" {
			msg += "; retry after " + retryAfter
		}
		return &Error{Category: CategoryRateLimit, Status: status, Message: msg, retryAfter: retryAfter}
	case status >= 500:
		return &Error{Category: CategoryUpstream, Status: status, Message: "the upstream API returned a server error", retryAfter: retryAfter}
	default:
		return &Error{Category: CategoryUpstream, Status: status, Message: "the upstream API rejected the request"}
	}
}
