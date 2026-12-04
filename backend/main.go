package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/grafana/grafana-plugin-sdk-go/backend/datasource"
	"github.com/grafana/grafana-plugin-sdk-go/backend/instancemgmt"
	"github.com/grafana/grafana-plugin-sdk-go/backend/log"
	"github.com/grafana/grafana-plugin-sdk-go/data"
)

type source struct {
	endpoint *approvedEndpoint
}

type queryModel struct {
	TextField   string `json:"textField"`
	NumberField string `json:"numberField"`
}

func main() {
	endpoint, err := newEndpoint(os.Getenv("GF_PLUGIN_APPROVED_URL"), os.Getenv("GF_PLUGIN_APPROVED_IP"))
	if err != nil {
		log.DefaultLogger.Error("Invalid Data Studio administrator destination policy")
		os.Exit(1)
	}
	err = datasource.Manage("yesoreyeram-datastudio-datasource",
		func(context.Context, backend.DataSourceInstanceSettings) (instancemgmt.Instance, error) {
			return &source{endpoint: endpoint}, nil
		}, datasource.ManageOpts{})
	if err != nil {
		log.DefaultLogger.Error("Data Studio backend stopped")
		os.Exit(1)
	}
}

func (s *source) CheckHealth(context.Context, *backend.CheckHealthRequest) (*backend.CheckHealthResult, error) {
	return &backend.CheckHealthResult{
		Status: backend.HealthStatusOk, Message: "Administrator destination policy is configured",
	}, nil
}

func (s *source) QueryData(ctx context.Context, req *backend.QueryDataRequest) (*backend.QueryDataResponse, error) {
	if len(req.Queries) > 8 {
		return nil, errors.New("Data Studio supports up to eight targets per request")
	}
	result := backend.NewQueryDataResponse()
	for _, query := range req.Queries {
		result.Responses[query.RefID] = s.query(ctx, query)
	}
	return result, nil
}

func (s *source) query(ctx context.Context, query backend.DataQuery) backend.DataResponse {
	var model queryModel
	if len(query.JSON) > 4096 || json.Unmarshal(query.JSON, &model) != nil || !model.valid() {
		return backend.ErrDataResponse(backend.StatusBadRequest, "Select two distinct scalar JSON fields")
	}
	frame, err := s.endpoint.fetch(ctx, model)
	switch {
	case errors.Is(err, errBusy):
		return backend.ErrDataResponse(backend.StatusTooManyRequests, "Data Studio query capacity reached")
	case err != nil:
		return backend.ErrDataResponse(backend.StatusBadGateway, err.Error())
	default:
		return backend.DataResponse{Frames: []*data.Frame{frame}}
	}
}
