package phala

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestListKMSContracts(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/kms" {
			t.Errorf("path = %q, want /kms", r.URL.Path)
		}
		if v := r.Header.Get("X-Phala-Version"); v != "2026-06-23" {
			t.Errorf("X-Phala-Version = %q, want 2026-06-23", v)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{
			"items": [
				{"id":"kc_abc","slug":"phala","label":"Phala KMS","contract_address":"phala","chain_id":0,"policy_chain_id":8453,"policy_contract_address":"0x1234567890abcdef1234567890abcdef12345678","k256_pubkey":"0x0334c7","ca_pubkey":"0xca00","node_count":16}
			],
			"total": 1, "page": 1, "page_size": 20, "pages": 1
		}`)
	}))
	defer srv.Close()

	client, err := NewClient(WithAPIKey("k"), WithBaseURL(srv.URL))
	if err != nil {
		t.Fatal(err)
	}
	result, err := client.ListKMSContracts(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Items) != 1 {
		t.Fatalf("items = %d, want 1", len(result.Items))
	}
	c := result.Items[0]
	if c.Slug == nil || *c.Slug != "phala" {
		t.Errorf("slug = %v, want phala", c.Slug)
	}
	if c.K256Pubkey == nil || *c.K256Pubkey != "0x0334c7" {
		t.Errorf("k256_pubkey = %v, want 0x0334c7", c.K256Pubkey)
	}
	if c.ChainID != 0 || c.ContractAddress != "phala" {
		t.Errorf("identity = (%d, %q), want (0, phala)", c.ChainID, c.ContractAddress)
	}
	if c.PolicyChainID == nil || *c.PolicyChainID != 8453 {
		t.Errorf("policy_chain_id = %v, want 8453", c.PolicyChainID)
	}
	if c.PolicyContractAddress == nil || *c.PolicyContractAddress != "0x1234567890abcdef1234567890abcdef12345678" {
		t.Errorf("policy_contract_address = %v, want full policy address", c.PolicyContractAddress)
	}
	if c.NodeCount != 16 {
		t.Errorf("node_count = %d, want 16", c.NodeCount)
	}
}

func TestListKMSContractNodes(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/kms/phala/nodes" {
			t.Errorf("path = %q, want /kms/phala/nodes", r.URL.Path)
		}
		if v := r.Header.Get("X-Phala-Version"); v != "2026-06-23" {
			t.Errorf("X-Phala-Version = %q, want 2026-06-23", v)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{
			"items": [
				{"id":"kms_1","slug":"phala-prod3","url":"https://kms.dstack-pha-prod3.phala.network","version":"0.5.7","kms_type":"phala"}
			],
			"total": 1
		}`)
	}))
	defer srv.Close()

	client, err := NewClient(WithAPIKey("k"), WithBaseURL(srv.URL))
	if err != nil {
		t.Fatal(err)
	}
	result, err := client.ListKMSContractNodes(context.Background(), "phala")
	if err != nil {
		t.Fatal(err)
	}
	if result.Total != 1 || len(result.Items) != 1 {
		t.Fatalf("total = %d, items = %d, want 1/1", result.Total, len(result.Items))
	}
	if result.Items[0].URL != "https://kms.dstack-pha-prod3.phala.network" {
		t.Errorf("url = %q", result.Items[0].URL)
	}
}

func TestGetKMSListStaysLegacyVersion(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if v := r.Header.Get("X-Phala-Version"); v != "2026-05-22" {
			t.Errorf("X-Phala-Version = %q, want 2026-05-22 (legacy pin)", v)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"items":[],"total":0,"page":1,"page_size":20,"pages":0}`)
	}))
	defer srv.Close()

	client, err := NewClient(WithAPIKey("k"), WithBaseURL(srv.URL))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := client.GetKMSList(context.Background()); err != nil {
		t.Fatal(err)
	}
}

func TestKMSFinalityAndOnChainSlugFields(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/kms/fast-eth":
			if r.Header.Get("X-Phala-Version") == "2026-06-23" {
				_, _ = io.WriteString(w, `{"id":"kc_1","slug":"fast-eth","label":"Ethereum (Fast Finality)","contract_address":"0x1111","chain_id":1,"k256_pubkey":"0x02aa","node_count":2,"policy_chain_id":8453,"policy_contract_address":"0x2222","block_tag":"latest","finality_eta_seconds":0,"finality_confirmations":0}`)
				return
			}
			_, _ = io.WriteString(w, `{"id":"kms_1","slug":"fast-eth","url":"https://kms.example.com","version":"0.6.5","chain_id":1,"k256_pubkey":"0x02aa","block_tag":"latest","finality_eta_seconds":0,"finality_confirmations":0}`)
		case "/kms/on-chain/ethereum":
			_, _ = io.WriteString(w, `{"chain_name":"Ethereum","chain_id":1,"contracts":[{"slug":"fast-eth","label":"Ethereum (Fast Finality)","contract_address":"0x1111","chain_id":1,"chain_name":"Ethereum","policy_chain_id":8453,"policy_contract_address":"0x2222"}]}`)
		}
	}))
	defer srv.Close()

	client, err := NewClient(WithAPIKey("k"), WithBaseURL(srv.URL))
	if err != nil {
		t.Fatal(err)
	}

	contract, err := client.GetKMSContract(context.Background(), "fast-eth")
	if err != nil {
		t.Fatal(err)
	}
	if contract.BlockTag == nil || *contract.BlockTag != "latest" || contract.FinalityETASeconds == nil || *contract.FinalityETASeconds != 0 || contract.FinalityConfirmations == nil || *contract.FinalityConfirmations != 0 {
		t.Fatalf("unexpected contract finality fields: %+v", contract)
	}
	if contract.PolicyChainID == nil || *contract.PolicyChainID != 8453 || contract.PolicyContractAddress == nil || *contract.PolicyContractAddress != "0x2222" {
		t.Fatalf("unexpected contract policy fields: %+v", contract)
	}

	info, err := client.GetKMSInfo(context.Background(), "fast-eth")
	if err != nil {
		t.Fatal(err)
	}
	if info.K256Pubkey == nil || *info.K256Pubkey != "0x02aa" || info.BlockTag == nil || *info.BlockTag != "latest" || info.FinalityETASeconds == nil || *info.FinalityETASeconds != 0 || info.FinalityConfirmations == nil || *info.FinalityConfirmations != 0 {
		t.Fatalf("unexpected info fields: %+v", info)
	}

	detail, err := client.GetKMSOnChainDetail(context.Background(), "ethereum")
	if err != nil {
		t.Fatal(err)
	}
	if len(detail.Contracts) != 1 || detail.Contracts[0].Slug == nil || *detail.Contracts[0].Slug != "fast-eth" || detail.Contracts[0].Label == nil || *detail.Contracts[0].Label != "Ethereum (Fast Finality)" {
		t.Fatalf("unexpected on-chain detail contracts: %+v", detail.Contracts)
	}
	if detail.Contracts[0].PolicyChainID == nil || *detail.Contracts[0].PolicyChainID != 8453 || detail.Contracts[0].PolicyContractAddress == nil || *detail.Contracts[0].PolicyContractAddress != "0x2222" {
		t.Fatalf("unexpected on-chain detail policy fields: %+v", detail.Contracts[0])
	}
}
