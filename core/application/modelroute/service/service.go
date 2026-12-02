package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	modelrouteapi "myai/core/application/modelroute/api"
	domain "myai/core/domain/modelroute"
	modelport "myai/core/port/model"
	repository "myai/core/port/modelroute"
	repositoryport "myai/core/port/repository"
)

var _ modelrouteapi.Service = Service{}

type Service struct {
	Repository repository.Repository
	Models     modelport.Registry
	Metadata   modelport.MetadataProvider
	Usage      interface {
		IsModelInUse(context.Context, string) (bool, error)
	}
	Now func() time.Time
}

func (s Service) List(ctx context.Context) ([]domain.Group, error) {
	if s.Repository == nil {
		return nil, errors.New("route group repository is nil")
	}
	groups, err := s.Repository.ListGroups(ctx)
	if err != nil {
		return nil, err
	}
	for index := range groups {
		groups[index] = domain.Normalize(groups[index])
	}
	return groups, nil
}

func (s Service) Get(ctx context.Context, id string) (domain.Group, error) {
	if s.Repository == nil {
		return domain.Group{}, errors.New("route group repository is nil")
	}
	return s.Repository.GetGroup(ctx, strings.TrimSpace(id))
}

func (s Service) Save(ctx context.Context, group domain.Group) (domain.Group, error) {
	if s.Repository == nil {
		return domain.Group{}, errors.New("route group repository is nil")
	}
	group = domain.Normalize(group)
	if err := group.Validate(); err != nil {
		return domain.Group{}, err
	}
	if group.Strategy == "" {
		group.Strategy = domain.StrategyPerTurnFixed
	}
	if len(group.IntentGroups) > 0 && group.IntentConfidence == 0 {
		group.IntentConfidence = 0.65
	}
	if group.Enabled && s.Models == nil {
		return domain.Group{}, errors.New("model registry is required to enable a route group")
	}
	for _, memberID := range group.Members {
		if !group.Enabled {
			break
		}
		if !s.Models.HasModel(memberID) {
			return domain.Group{}, fmt.Errorf("route group member is not enabled or registered: %s", memberID)
		}
		if s.Metadata != nil {
			if info, found := s.Metadata.GetModelInfo(memberID); found && !info.Enabled {
				return domain.Group{}, fmt.Errorf("route group member is disabled: %s", memberID)
			}
		}
	}
	if group.Enabled && group.IntentModelID != "" {
		if !s.Models.HasModel(group.IntentModelID) {
			return domain.Group{}, fmt.Errorf("route intent classifier model is not enabled or registered: %s", group.IntentModelID)
		}
		if s.Metadata != nil {
			if info, found := s.Metadata.GetModelInfo(group.IntentModelID); found && !info.Enabled {
				return domain.Group{}, fmt.Errorf("route intent classifier model is disabled: %s", group.IntentModelID)
			}
		}
	}
	old, err := s.Repository.GetGroup(ctx, group.ID)
	switch {
	case err == nil:
		group.CreatedAt = old.CreatedAt
	case errors.Is(err, repositoryport.ErrNotFound):
		if group.CreatedAt.IsZero() {
			group.CreatedAt = s.now()
		}
	case err != nil:
		return domain.Group{}, err
	}
	group.UpdatedAt = s.now()
	if err := s.Repository.SaveGroup(ctx, group); err != nil {
		return domain.Group{}, err
	}
	return group, nil
}

func (s Service) Delete(ctx context.Context, id string) error {
	if s.Repository == nil {
		return errors.New("route group repository is nil")
	}
	id = strings.TrimSpace(id)
	if id == "" {
		return errors.New("route group id is empty")
	}
	if s.Usage != nil {
		inUse, err := s.Usage.IsModelInUse(ctx, (domain.Group{ID: id}).SelectionID())
		if err != nil {
			return fmt.Errorf("cannot verify route group usage: %w", err)
		}
		if inUse {
			return fmt.Errorf("cannot delete route group %s because a session uses it", id)
		}
	}
	return s.Repository.DeleteGroup(ctx, id)
}

func (s Service) IsModelReferenced(ctx context.Context, modelID string) (bool, error) {
	groups, err := s.List(ctx)
	if err != nil {
		return false, err
	}
	modelID = strings.TrimSpace(modelID)
	for _, group := range groups {
		if group.IntentModelID == modelID {
			return true, nil
		}
		for _, member := range group.Members {
			if member == modelID {
				return true, nil
			}
		}
	}
	return false, nil
}

func (s Service) now() time.Time {
	if s.Now != nil {
		return s.Now().UTC()
	}
	return time.Now().UTC()
}
