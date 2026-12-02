package repository

import (
	"context"
	"errors"
	"strings"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	mongomapper "myai/core/adapter/persistence/mongo/mapper"
	"myai/core/adapter/persistence/mongo/po"
	domain "myai/core/domain/modelroute"
	repositoryport "myai/core/port/repository"
)

const modelRouteGroupsCollection = "model_route_groups"

func (m *Store) SaveGroup(ctx context.Context, group domain.Group) error {
	group = domain.Normalize(group)
	if err := group.Validate(); err != nil {
		return err
	}
	document := mongomapper.ModelRouteGroupDocumentFromDomain(group)
	_, err := m.template.UpdateOne(ctx, modelRouteGroupsCollection, bson.M{"_id": document.ID}, bson.M{
		"$set": bson.M{
			"name": document.Name, "enabled": document.Enabled, "strategy": document.Strategy,
			"fallback_enabled": document.FallbackEnabled, "members": document.Members,
			"planner_model_id": document.PlannerModelID, "planner_fallbacks": document.PlannerFallbacks,
			"executor_model_id": document.ExecutorModelID, "executor_fallbacks": document.ExecutorFallbacks,
			"intent_model_id": document.IntentModelID, "intent_confidence": document.IntentConfidence,
			"intent_groups": document.IntentGroups, "rules": document.Rules,
			"updated_at": document.UpdatedAt,
		},
		"$setOnInsert": bson.M{"_id": document.ID, "created_at": document.CreatedAt},
	}, options.UpdateOne().SetUpsert(true))
	return err
}

func (m *Store) GetGroup(ctx context.Context, id string) (domain.Group, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return domain.Group{}, errors.New("route group id is empty")
	}
	var document po.ModelRouteGroupDocument
	if err := m.template.FindOne(ctx, modelRouteGroupsCollection, bson.M{"_id": id}, &document); err != nil {
		return domain.Group{}, repositoryError(err)
	}
	return mongomapper.ModelRouteGroupDomainFromDocument(document), nil
}

func (m *Store) ListGroups(ctx context.Context) ([]domain.Group, error) {
	var documents []po.ModelRouteGroupDocument
	if err := m.template.FindAll(ctx, modelRouteGroupsCollection, bson.M{}, &documents, options.Find().SetSort(bson.D{{Key: "_id", Value: 1}})); err != nil {
		return nil, err
	}
	groups := make([]domain.Group, 0, len(documents))
	for _, document := range documents {
		groups = append(groups, mongomapper.ModelRouteGroupDomainFromDocument(document))
	}
	return groups, nil
}

func (m *Store) DeleteGroup(ctx context.Context, id string) error {
	id = strings.TrimSpace(id)
	if id == "" {
		return errors.New("route group id is empty")
	}
	result, err := m.template.DeleteMany(ctx, modelRouteGroupsCollection, bson.M{"_id": id})
	if err != nil {
		return err
	}
	if result.DeletedCount == 0 {
		return repositoryport.ErrNotFound
	}
	return nil
}
