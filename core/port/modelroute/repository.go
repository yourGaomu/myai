package modelroute

import (
	"context"

	domain "myai/core/domain/modelroute"
)

type Repository interface {
	SaveGroup(ctx context.Context, group domain.Group) error
	GetGroup(ctx context.Context, id string) (domain.Group, error)
	ListGroups(ctx context.Context) ([]domain.Group, error)
	DeleteGroup(ctx context.Context, id string) error
}
