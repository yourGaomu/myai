package service

import (
	"context"
	"errors"
	"sort"
	"strings"

	agentrunapi "myai/core/application/agentrun/api"
	agentrunquery "myai/core/application/agentrun/query"
	agentrunresult "myai/core/application/agentrun/result"
	domainagentrun "myai/core/domain/agentrun"
	agentrunport "myai/core/port/agentrun"
)

type QueryService struct {
	Repository agentrunport.Repository
}

var _ agentrunapi.QueryService = QueryService{}

func (s QueryService) ListSessionRuns(ctx context.Context, query agentrunquery.ListSessionRuns) ([]agentrunresult.Snapshot, error) {
	if s.Repository == nil {
		return nil, errors.New("agent run repository is nil")
	}
	sessionID := strings.TrimSpace(query.SessionID)
	if sessionID == "" {
		return nil, errors.New("agent run session id is empty")
	}
	runs, err := s.Repository.ListRuns(ctx, sessionID, query.Limit)
	if err != nil {
		return nil, err
	}
	if len(query.RunIDs) > 0 {
		reconciled, listErr := s.Repository.ListRunsByIDs(ctx, sessionID, query.RunIDs)
		if listErr != nil {
			return nil, listErr
		}
		seen := make(map[string]struct{}, len(runs)+len(reconciled))
		for _, run := range runs {
			seen[run.ID] = struct{}{}
		}
		for _, run := range reconciled {
			if _, exists := seen[run.ID]; exists {
				continue
			}
			seen[run.ID] = struct{}{}
			runs = append(runs, run)
		}
	}
	sort.Slice(runs, func(i, j int) bool { return runs[i].StartedAt.Before(runs[j].StartedAt) })
	runIDs := make([]string, 0, len(runs))
	for _, run := range runs {
		runIDs = append(runIDs, run.ID)
	}
	events, err := s.Repository.ListEvents(ctx, runIDs)
	if err != nil {
		return nil, err
	}
	byRun := make(map[string][]domainagentrun.Event, len(runs))
	for _, event := range events {
		byRun[event.RunID] = append(byRun[event.RunID], event)
	}
	result := make([]agentrunresult.Snapshot, 0, len(runs))
	for _, run := range runs {
		events := byRun[run.ID]
		for _, event := range events {
			if (event.Type == domainagentrun.EventTypePlanUpdate || event.Type == domainagentrun.EventTypeProgress) && (event.TotalSteps > 0 || event.CurrentStep > 0) {
				run.CurrentStep, run.TotalSteps = event.CurrentStep, event.TotalSteps
			}
		}
		result = append(result, agentrunresult.Snapshot{Run: run, Events: events})
	}
	return result, nil
}
