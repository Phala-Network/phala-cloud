package phala_test

import (
	"encoding/json"
	"testing"

	"github.com/Phala-Network/phala-cloud/go"
)

func TestCVMKMSPublicKeys(t *testing.T) {
	var cvm phala.CVMInfo
	if err := json.Unmarshal([]byte(`{"kms_info":{"k256_pubkey":"0x02aa","encrypted_env_pubkey":"0xbb"}}`), &cvm); err != nil {
		t.Fatal(err)
	}
	kms := cvm.KMSInfo
	if kms == nil || kms.K256Pubkey == nil || *kms.K256Pubkey != "0x02aa" {
		t.Fatalf("missing or incorrect KMS verification key: %+v", kms)
	}
	if kms.EncryptedEnvPubkey == nil || *kms.EncryptedEnvPubkey != "0xbb" {
		t.Fatalf("missing or incorrect environment encryption key: %+v", kms)
	}
}
