package agentrun

import (
	"context"
	"errors"

	domainagentrun "myai/core/domain/agentrun"
)

var ErrNotFound = errors.New("agent run not found")
var ErrNotRunning = errors.New("agent run is not running")

type Repository interface {
	SaveRun(ctx context.Context, run domainagentrun.Run) error
	FinalizeRun(ctx context.Context, run domainagentrun.Run, event domainagentrun.Event) (domainagentrun.Run, bool, error)
	GetRun(ctx context.Context, runID string) (domainagentrun.Run, error)
	ListRunning(ctx context.Context, ownerID string) ([]domainagentrun.Run, error)
	NextEventSequence(ctx context.Context, runID string) (int64, error)
	SaveEvent(ctx context.Context, event domainagentrun.Event) error
	ReplaceEventContent(ctx context.Context, runID string, eventID string, content string, truncated bool) error
	ListRuns(ctx context.Context, sessionID string, limit int) ([]domainagentrun.Run, error)
	ListRunsByIDs(ctx context.Context, sessionID string, runIDs []string) ([]domainagentrun.Run, error)
	ListEvents(ctx context.Context, runIDs []string) ([]domainagentrun.Event, error)
}

type IDGenerator interface {
	NewID() string
}
