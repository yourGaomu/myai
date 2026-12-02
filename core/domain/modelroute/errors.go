package modelroute

import "errors"

// ErrModelUnavailable identifies exhausted transient/compatibility failures in
// a routed group. Plan execution must pause this condition instead of retrying
// the step or asking the Planner to rewrite a healthy plan.
var ErrModelUnavailable = errors.New("route group model unavailable")

// ErrRouteConfiguration identifies a stale/invalid route group selection or
// a group with no eligible member. Replanning cannot repair this condition.
var ErrRouteConfiguration = errors.New("route group configuration is unavailable")
