//! Tests for the X-Ray proof verifier stub (issue #456).
//!
//! Format under test is documented in `app/contract/docs/ZK-PROOF-SPEC.md`.

use crate::{errors::QuickexError, QuickexContract, QuickexContractClient};
use soroban_sdk::{Bytes, BytesN, Env};

fn setup<'a>() -> (Env, QuickexContractClient<'a>) {
    let env = Env::default();
    let contract_id = env.register(QuickexContract, ());
    let client = QuickexContractClient::new(&env, &contract_id);
    (env, client)
}

/// Independent reference implementation of the spec (does not call contract code).
fn reference_commitment(env: &Env, amount: i128, blinding: &[u8; 32]) -> BytesN<32> {
    let mut preimage = Bytes::from_slice(env, b"QUICKEX_XRAY_COMMIT_V1");
    preimage.push_back(0x01);
    preimage.append(&Bytes::from_array(env, &amount.to_be_bytes()));
    preimage.append(&Bytes::from_array(env, blinding));
    env.crypto().sha256(&preimage).into()
}

fn build_proof(env: &Env, version: u8, amount: i128, blinding: &[u8; 32]) -> Bytes {
    let mut proof = Bytes::new(env);
    proof.push_back(version);
    proof.append(&Bytes::from_array(env, &amount.to_be_bytes()));
    proof.append(&Bytes::from_array(env, blinding));
    proof
}

const BLINDING: [u8; 32] = [0xA5; 32];

// ---------------------------------------------------------------------------
// Happy path
// ---------------------------------------------------------------------------

#[test]
fn test_verify_proof_valid_commitment_valid_proof_returns_true() {
    let (env, client) = setup();
    let amount = 1_500_000i128;
    let commitment = reference_commitment(&env, amount, &BLINDING);
    let proof = build_proof(&env, 0x01, amount, &BLINDING);

    assert_eq!(proof.len(), 49);
    assert!(client.verify_proof(&commitment, &proof));
}

#[test]
fn test_verify_proof_zero_and_max_amounts() {
    let (env, client) = setup();
    for amount in [0i128, 1, i128::MAX] {
        let commitment = reference_commitment(&env, amount, &BLINDING);
        let proof = build_proof(&env, 0x01, amount, &BLINDING);
        assert!(client.verify_proof(&commitment, &proof));
    }
}

#[test]
fn test_create_xray_commitment_matches_spec() {
    let (env, client) = setup();
    let amount = 42i128;
    let blinding = BytesN::from_array(&env, &BLINDING);

    let commitment = client.create_xray_commitment(&amount, &blinding);
    assert_eq!(commitment, reference_commitment(&env, amount, &BLINDING));

    let proof = build_proof(&env, 0x01, amount, &BLINDING);
    assert!(client.verify_proof(&commitment, &proof));
}

#[test]
fn test_create_xray_commitment_rejects_negative_amount() {
    let (env, client) = setup();
    let blinding = BytesN::from_array(&env, &BLINDING);
    let result = client.try_create_xray_commitment(&-1i128, &blinding);
    assert_eq!(result, Err(Ok(QuickexError::InvalidAmount)));
}

// ---------------------------------------------------------------------------
// Negative paths: valid commitment + invalid proof -> false
// ---------------------------------------------------------------------------

#[test]
fn test_verify_proof_valid_commitment_invalid_proof_returns_false() {
    let (env, client) = setup();
    let amount = 1_500_000i128;
    let commitment = reference_commitment(&env, amount, &BLINDING);

    // Wrong amount.
    let proof = build_proof(&env, 0x01, amount + 1, &BLINDING);
    assert!(!client.verify_proof(&commitment, &proof));
}

#[test]
fn test_verify_proof_wrong_blinding_returns_false() {
    let (env, client) = setup();
    let amount = 1_000i128;
    let commitment = reference_commitment(&env, amount, &BLINDING);
    let mut other = BLINDING;
    other[31] ^= 0x01;
    assert!(!client.verify_proof(&commitment, &build_proof(&env, 0x01, amount, &other)));
}

#[test]
fn test_verify_proof_unknown_or_reserved_version_returns_false() {
    let (env, client) = setup();
    let amount = 1_000i128;
    let commitment = reference_commitment(&env, amount, &BLINDING);
    for version in [0x00u8, 0x02, 0xFF] {
        let proof = build_proof(&env, version, amount, &BLINDING);
        assert!(!client.verify_proof(&commitment, &proof));
    }
}

#[test]
fn test_verify_proof_malformed_length_returns_false() {
    let (env, client) = setup();
    let amount = 1_000i128;
    let commitment = reference_commitment(&env, amount, &BLINDING);

    // Empty.
    assert!(!client.verify_proof(&commitment, &Bytes::new(&env)));

    // Truncated by one byte.
    let full = build_proof(&env, 0x01, amount, &BLINDING);
    assert!(!client.verify_proof(&commitment, &full.slice(0..48)));

    // Trailing garbage.
    let mut extended = full.clone();
    extended.push_back(0x00);
    assert!(!client.verify_proof(&commitment, &extended));
}

#[test]
fn test_verify_proof_negative_amount_returns_false() {
    let (env, client) = setup();
    // Commitment computed over a negative amount by the reference helper must
    // still be rejected: negative amounts are never valid openings.
    let commitment = reference_commitment(&env, -5, &BLINDING);
    let proof = build_proof(&env, 0x01, -5, &BLINDING);
    assert!(!client.verify_proof(&commitment, &proof));
}

#[test]
fn test_verify_proof_mismatched_commitment_returns_false() {
    let (env, client) = setup();
    let proof = build_proof(&env, 0x01, 1_000, &BLINDING);
    let wrong = BytesN::from_array(&env, &[0u8; 32]);
    assert!(!client.verify_proof(&wrong, &proof));
}

#[test]
fn test_verify_proof_not_interchangeable_with_escrow_commitment() {
    // Domain separation: an escrow amount commitment (KECCAK256 over owner ||
    // amount || salt) must never verify as an X-Ray commitment.
    use soroban_sdk::testutils::Address as _;
    let (env, client) = setup();
    let owner = soroban_sdk::Address::generate(&env);
    let salt = Bytes::from_array(&env, &BLINDING);
    let escrow_commitment = client.create_amount_commitment(&owner, &1_000, &salt);
    let proof = build_proof(&env, 0x01, 1_000, &BLINDING);
    assert!(!client.verify_proof(&escrow_commitment, &proof));
}

// ---------------------------------------------------------------------------
// Version 0x02 — Groth16 over BLS12-381 (Issue #697)
// ---------------------------------------------------------------------------

#[test]
fn test_groth16_v2_valid_proof_verifies_true_and_rejects_tampered() {
    use crate::zk_verifier::{ZkVerifyingKey, PROOF_VERSION_GROTH16_BLS12_381};
    use soroban_sdk::{
        crypto::bls12_381::{Fr, G1Affine, G2Affine},
        testutils::Address as _,
        Address, Vec,
    };

    let (env, client) = setup();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    client.initialize(&admin);

    // Standard BLS12-381 uncompressed G1 and G2 generators.
    let g1_gen_bytes: [u8; 96] = [
        0x17, 0xf1, 0xd3, 0xa7, 0x31, 0x97, 0xd7, 0x94, 0x26, 0x95, 0x63, 0x8c, 0x4f, 0xa9, 0xac,
        0x0f, 0xc3, 0x68, 0x8c, 0x4f, 0x97, 0x74, 0xb9, 0x05, 0xa1, 0x4e, 0x3a, 0x3f, 0x17, 0x1b,
        0xac, 0x58, 0x6c, 0x55, 0xe8, 0x3f, 0xf9, 0x7a, 0x1a, 0xef, 0xfb, 0x3a, 0xf0, 0x0a, 0xdb,
        0x22, 0xc6, 0xbb, 0x08, 0xb3, 0xf4, 0x81, 0xe3, 0xaa, 0xa0, 0xf1, 0xa0, 0x9e, 0x30, 0xed,
        0x74, 0x1d, 0x8a, 0xe4, 0xfc, 0xf5, 0xe0, 0x95, 0xd5, 0xd0, 0x0a, 0xf6, 0x00, 0xdb, 0x18,
        0xcb, 0x2c, 0x04, 0xb3, 0xed, 0xd0, 0x3c, 0xc7, 0x44, 0xa2, 0x88, 0x8a, 0xe4, 0x0c, 0xaa,
        0x23, 0x29, 0x46, 0xc5, 0xe7, 0xe1,
    ];
    let g2_gen_bytes: [u8; 192] = [
        0x13, 0xe0, 0x2b, 0x60, 0x52, 0x71, 0x9f, 0x60, 0x7d, 0xac, 0xd3, 0xa0, 0x88, 0x27, 0x4f,
        0x65, 0x59, 0x6b, 0xd0, 0xd0, 0x99, 0x20, 0xb6, 0x1a, 0xb5, 0xda, 0x61, 0xbb, 0xdc, 0x7f,
        0x50, 0x49, 0x33, 0x4c, 0xf1, 0x12, 0x13, 0x94, 0x5d, 0x57, 0xe5, 0xac, 0x7d, 0x05, 0x5d,
        0x04, 0x2b, 0x7e, 0x02, 0x4a, 0xa2, 0xb2, 0xf0, 0x8f, 0x0a, 0x91, 0x26, 0x08, 0x05, 0x27,
        0x2d, 0xc5, 0x10, 0x51, 0xc6, 0xe4, 0x7a, 0xd4, 0xfa, 0x40, 0x3b, 0x02, 0xb4, 0x51, 0x0b,
        0x64, 0x7a, 0xe3, 0xd1, 0x77, 0x0b, 0xac, 0x03, 0x26, 0xa8, 0x05, 0xbb, 0xef, 0xd4, 0x80,
        0x56, 0xc8, 0xc1, 0x21, 0xbd, 0xb8, 0x06, 0x06, 0xc4, 0xa0, 0x2e, 0xa7, 0x34, 0xcc, 0x32,
        0xac, 0xd2, 0xb0, 0x2b, 0xc2, 0x8b, 0x99, 0xcb, 0x3e, 0x28, 0x7e, 0x85, 0xa7, 0x63, 0xaf,
        0x26, 0x74, 0x92, 0xab, 0x57, 0x2e, 0x99, 0xab, 0x3f, 0x37, 0x0d, 0x27, 0x5c, 0xec, 0x1d,
        0xa1, 0xaa, 0xa9, 0x07, 0x5f, 0xf0, 0x5f, 0x79, 0xbe, 0x0c, 0xe5, 0xd5, 0x27, 0x72, 0x7d,
        0x6e, 0x11, 0x8c, 0xc9, 0xcd, 0xc6, 0xda, 0x2e, 0x35, 0x1a, 0xad, 0xfd, 0x9b, 0xaa, 0x8c,
        0xbd, 0xd3, 0xa7, 0x6d, 0x42, 0x9a, 0x69, 0x51, 0x60, 0xd1, 0x2c, 0x92, 0x3a, 0xc9, 0xcc,
        0x3b, 0xac, 0xa2, 0x89, 0xe1, 0x93, 0x54, 0x86, 0x08, 0xb8, 0x28, 0x01,
    ];

    let g1_b = BytesN::from_array(&env, &g1_gen_bytes);
    let g2_b = BytesN::from_array(&env, &g2_gen_bytes);

    let mut ic = Vec::new(&env);
    ic.push_back(g1_b.clone());
    ic.push_back(g1_b.clone());
    ic.push_back(g1_b.clone());

    let vk = ZkVerifyingKey {
        alpha_g1: g1_b.clone(),
        beta_g2: g2_b.clone(),
        gamma_g2: g2_b.clone(),
        delta_g2: g2_b.clone(),
        ic,
    };
    client.set_zk_verifying_key(&admin, &vk);

    let mut commit_arr = [0u8; 32];
    commit_arr[31] = 1;
    let commitment = BytesN::from_array(&env, &commit_arr);

    let mut nullifier_arr = [0u8; 32];
    nullifier_arr[31] = 2;

    // A = 6 * G1, B = G2, C = G1 satisfies:
    // e(-6*G1, G2) * e(G1, G2) * e((1+1+2)*G1, G2) * e(G1, G2) = 1
    let mut six_arr = [0u8; 32];
    six_arr[31] = 6;
    let bls = env.crypto().bls12_381();
    let a_pt = bls.g1_mul(
        &G1Affine::from_bytes(g1_b.clone()),
        &Fr::from_bytes(BytesN::from_array(&env, &six_arr)),
    );
    let _b_pt = G2Affine::from_bytes(g2_b.clone());

    let mut proof = Bytes::new(&env);
    proof.push_back(PROOF_VERSION_GROTH16_BLS12_381);
    proof.append(&Bytes::from(a_pt.to_bytes()));
    proof.append(&Bytes::from(g2_b.clone()));
    proof.append(&Bytes::from(g1_b.clone()));
    proof.append(&Bytes::from_array(&env, &commit_arr));
    proof.append(&Bytes::from_array(&env, &nullifier_arr));

    assert!(client.verify_proof(&commitment, &proof));

    // Mismatched commitment returns false without panicking.
    let mut wrong_commit = commit_arr;
    wrong_commit[31] = 9;
    assert!(!client.verify_proof(&BytesN::from_array(&env, &wrong_commit), &proof));

    // Tampered nullifier returns false without panicking.
    let mut tampered = proof.clone();
    tampered.set(448, 3);
    assert!(!client.verify_proof(&commitment, &tampered));

    // Invalid G1 encoding (compression flag set) returns false without panicking.
    let mut bad_encoding = proof.clone();
    bad_encoding.set(1, 0x80);
    assert!(!client.verify_proof(&commitment, &bad_encoding));

    // Disabling v1 plaintext openings rejects 0x01 proofs.
    client.set_zk_v1_allowed(&admin, &false);
    let v1_commit = reference_commitment(&env, 1_500_000, &BLINDING);
    let v1_proof = build_proof(&env, 0x01, 1_500_000, &BLINDING);
    assert!(!client.verify_proof(&v1_commit, &v1_proof));
}
