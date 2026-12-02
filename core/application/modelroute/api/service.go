package api

import (
	"context"

	domain "myai/core/domain/modelroute"
)

type Service interface {
	List(ctx context.Context) ([]domain.Group, error)
	Get(ctx context.Context, id string) (domain.Group, error)
	Save(ctx context.Context, group domain.Group) (domain.Group, error)
	Delete(ctx context.Context, id string) error
	IsModelReferenced(ctx context.Context, modelID string) (bool, error)
}
