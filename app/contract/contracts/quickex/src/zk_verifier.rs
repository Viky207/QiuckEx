//! # X-Ray proof verifier
//!
//! On-chain verifier entry point for X-Ray privacy mode (issues #456, #697).
//!
//! ## Supported proof versions
//!
//! - **`0x01` (testnet-only MVP):** SHA-256 hash-commitment opening
//!   (`version || BE128(amount) || blinding`, 49 bytes). Reveals `amount` and
//!   `blinding` on-chain; explicitly gated off on mainnet builds and via
//!   `DataKey::ZkPlaintextOpeningAllowed`.
//! - **`0x02` (Groth16 over BLS12-381):** Zero-knowledge proof verified using
//!   Soroban's native `env.crypto().bls12_381()` host primitives
//!   (`0x02 || A (G1, 96B) || B (G2, 192B) || C (G1, 96B) || commitment (32B) || nullifier (32B)`,
//!   449 bytes).
//!
//! ## Guarantees
//!
//! - Never panics on malformed input; any malformed proof, invalid curve point,
//!   out-of-range scalar, or missing verifying key returns `false`.
//! - See `app/contract/docs/ZK-PROOF-SPEC.md` and `docs/adr/0008-groth16-bls12-381-zk-verifier.md`.

use crate::{errors::QuickexError, storage::DataKey};
use soroban_sdk::{
    contracttype,
    crypto::bls12_381::{Fr, G1Affine, G2Affine},
    Bytes, BytesN, Env, Vec,
};

/// Domain-separation tag so X-Ray commitments can never collide with the
/// escrow amount commitments in [`crate::commitment`].
pub const XRAY_DOMAIN_TAG: &[u8] = b"QUICKEX_XRAY_COMMIT_V1";

/// Proof format version for the SHA-256 hash-commitment opening (testnet only).
pub const PROOF_VERSION_SHA256_OPENING: u8 = 0x01;

/// Proof format version for Groth16 over BLS12-381 (Issue #697).
pub const PROOF_VERSION_GROTH16_BLS12_381: u8 = 0x02;

/// Byte length of the version prefix.
const VERSION_LEN: u32 = 1;
/// Byte length of a big-endian `i128` amount.
const AMOUNT_LEN: u32 = 16;
/// Byte length of the blinding factor.
pub const BLINDING_LEN: u32 = 32;
/// Exact byte length of a version `0x01` proof.
pub const SHA256_OPENING_PROOF_LEN: u32 = VERSION_LEN + AMOUNT_LEN + BLINDING_LEN;

/// Uncompressed BLS12-381 G1 affine point byte length.
pub const G1_LEN: u32 = 96;
/// Uncompressed BLS12-381 G2 affine point byte length.
pub const G2_LEN: u32 = 192;
/// Public input scalar byte length (Fr, 32 bytes big-endian).
pub const SCALAR_LEN: u32 = 32;
/// Number of public inputs for version `0x02` (`commitment`, `nullifier`).
pub const GROTH16_PUBLIC_INPUT_COUNT: u32 = 2;
/// Required `ic` vector length (`1 + GROTH16_PUBLIC_INPUT_COUNT`).
pub const GROTH16_IC_LEN: u32 = 3;
/// Exact byte length of a version `0x02` Groth16 proof (449 bytes).
pub const GROTH16_PROOF_LEN: u32 =
    VERSION_LEN + G1_LEN + G2_LEN + G1_LEN + SCALAR_LEN + SCALAR_LEN;

/// BLS12-381 base field modulus `p` (48 bytes, big-endian).
const BLS12_381_FP_MODULUS: [u8; 48] = [
    0x1a, 0x01, 0x11, 0xea, 0x39, 0x7f, 0xe6, 0x9a, 0x4b, 0x1b, 0xa7, 0xb6, 0x43, 0x4b, 0xac,
    0xd7, 0x64, 0x77, 0x4b, 0x84, 0xf3, 0x85, 0x12, 0xbf, 0x67, 0x30, 0xd2, 0xa0, 0xf6, 0xb0,
    0xf6, 0x24, 0x1e, 0xab, 0xff, 0xfe, 0xb1, 0x53, 0xff, 0xff, 0xb9, 0xfe, 0xff, 0xff, 0xff,
    0xff, 0xaa, 0xab,
];

/// BLS12-381 scalar field modulus `r` (32 bytes, big-endian).
const BLS12_381_FR_MODULUS: [u8; 32] = [
    0x73, 0xed, 0xa7, 0x53, 0x29, 0x9d, 0x7d, 0x48, 0x33, 0x39, 0xd8, 0x08, 0x09, 0xa1, 0xd8,
    0x05, 0x53, 0xbd, 0xa4, 0x02, 0xff, 0xfe, 0x5b, 0xfe, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00,
    0x00, 0x01,
];

/// Groth16 verifying key over BLS12-381 stored in contract instance storage.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ZkVerifyingKey {
    pub alpha_g1: BytesN<96>,
    pub beta_g2: BytesN<192>,
    pub gamma_g2: BytesN<192>,
    pub delta_g2: BytesN<192>,
    /// Linear combination bases: `ic[0]` (constant), `ic[1]` (`commitment`), `ic[2]` (`nullifier`).
    pub ic: Vec<BytesN<96>>,
}

/// Store a validated Groth16 verifying key in instance storage.
pub fn set_verifying_key(env: &Env, vk: &ZkVerifyingKey) -> Result<(), QuickexError> {
    if vk.ic.len() != GROTH16_IC_LEN {
        return Err(QuickexError::InvalidCommitment);
    }
    if !is_valid_g1_encoding(&vk.alpha_g1.to_array(), false)
        || !is_valid_g2_encoding(&vk.beta_g2.to_array(), false)
        || !is_valid_g2_encoding(&vk.gamma_g2.to_array(), false)
        || !is_valid_g2_encoding(&vk.delta_g2.to_array(), false)
    {
        return Err(QuickexError::InvalidCommitment);
    }
    for point in vk.ic.iter() {
        if !is_valid_g1_encoding(&point.to_array(), true) {
            return Err(QuickexError::InvalidCommitment);
        }
    }
    env.storage()
        .instance()
        .set(&DataKey::ZkVerifyingKey, vk);
    Ok(())
}

/// Retrieve the registered Groth16 verifying key, if any.
pub fn get_verifying_key(env: &Env) -> Option<ZkVerifyingKey> {
    env.storage().instance().get(&DataKey::ZkVerifyingKey)
}

/// Check whether version `0x01` plaintext openings are enabled.
///
/// Mainnet builds (`feature = "mainnet"`) unconditionally reject `0x01`.
pub fn is_v1_allowed(env: &Env) -> bool {
    #[cfg(feature = "mainnet")]
    {
        let _ = env;
        false
    }
    #[cfg(not(feature = "mainnet"))]
    {
        env.storage()
            .instance()
            .get(&DataKey::ZkPlaintextOpeningAllowed)
            .unwrap_or(true)
    }
}

/// Explicitly enable or disable version `0x01` plaintext openings.
pub fn set_v1_allowed(env: &Env, allowed: bool) {
    env.storage()
        .instance()
        .set(&DataKey::ZkPlaintextOpeningAllowed, &allowed);
}

/// Compute the X-Ray commitment for `amount` and a 32-byte `blinding` factor.
///
/// This is the reference construction the backend must reproduce off-chain.
/// Returns `None` if `amount` is negative.
pub fn compute_commitment(env: &Env, amount: i128, blinding: &BytesN<32>) -> Option<BytesN<32>> {
    if amount < 0 {
        return None;
    }
    let mut preimage = Bytes::from_slice(env, XRAY_DOMAIN_TAG);
    preimage.push_back(PROOF_VERSION_SHA256_OPENING);
    preimage.append(&Bytes::from_array(env, &amount.to_be_bytes()));
    preimage.append(&Bytes::from(blinding.clone()));
    Some(env.crypto().sha256(&preimage).into())
}

/// Verify that `proof` is a valid proof for `commitment`.
///
/// Dispatches by leading version byte:
/// - `0x01`: SHA-256 opening (testnet-only, gated by [`is_v1_allowed`]).
/// - `0x02`: Groth16 over BLS12-381 using Soroban host primitives.
///
/// Returns `false` for unknown versions, wrong lengths, invalid curve encodings,
/// mismatched public inputs, or missing verifying key — never panics.
pub fn verify_proof(env: &Env, commitment: &BytesN<32>, proof: &Bytes) -> bool {
    if proof.is_empty() {
        return false;
    }
    match proof.get(0) {
        Some(PROOF_VERSION_SHA256_OPENING) => {
            if !is_v1_allowed(env) {
                return false;
            }
            verify_sha256_opening(env, commitment, proof)
        }
        Some(PROOF_VERSION_GROTH16_BLS12_381) => verify_groth16_bls12_381(env, commitment, proof),
        _ => false,
    }
}

fn verify_sha256_opening(env: &Env, commitment: &BytesN<32>, proof: &Bytes) -> bool {
    if proof.len() != SHA256_OPENING_PROOF_LEN {
        return false;
    }

    let mut amount_bytes = [0u8; AMOUNT_LEN as usize];
    proof
        .slice(VERSION_LEN..VERSION_LEN + AMOUNT_LEN)
        .copy_into_slice(&mut amount_bytes);
    let amount = i128::from_be_bytes(amount_bytes);

    let mut blinding_bytes = [0u8; BLINDING_LEN as usize];
    proof
        .slice(VERSION_LEN + AMOUNT_LEN..SHA256_OPENING_PROOF_LEN)
        .copy_into_slice(&mut blinding_bytes);
    let blinding = BytesN::from_array(env, &blinding_bytes);

    match compute_commitment(env, amount, &blinding) {
        Some(expected) => expected == *commitment,
        None => false,
    }
}

fn verify_groth16_bls12_381(env: &Env, commitment: &BytesN<32>, proof: &Bytes) -> bool {
    if proof.len() != GROTH16_PROOF_LEN {
        return false;
    }

    let vk = match get_verifying_key(env) {
        Some(v) if v.ic.len() == GROTH16_IC_LEN => v,
        _ => return false,
    };

    // Fixed offsets for version 0x02 proof layout.
    const OFF_A: u32 = VERSION_LEN; // 1
    const OFF_B: u32 = OFF_A + G1_LEN; // 97
    const OFF_C: u32 = OFF_B + G2_LEN; // 289
    const OFF_COMMIT: u32 = OFF_C + G1_LEN; // 385
    const OFF_NULLIFIER: u32 = OFF_COMMIT + SCALAR_LEN; // 417

    let mut a_arr = [0u8; G1_LEN as usize];
    proof.slice(OFF_A..OFF_B).copy_into_slice(&mut a_arr);

    let mut b_arr = [0u8; G2_LEN as usize];
    proof.slice(OFF_B..OFF_C).copy_into_slice(&mut b_arr);

    let mut c_arr = [0u8; G1_LEN as usize];
    proof.slice(OFF_C..OFF_COMMIT).copy_into_slice(&mut c_arr);

    let mut pub_commit_arr = [0u8; SCALAR_LEN as usize];
    proof
        .slice(OFF_COMMIT..OFF_NULLIFIER)
        .copy_into_slice(&mut pub_commit_arr);

    let mut pub_nullifier_arr = [0u8; SCALAR_LEN as usize];
    proof
        .slice(OFF_NULLIFIER..GROTH16_PROOF_LEN)
        .copy_into_slice(&mut pub_nullifier_arr);

    // Public input 1 must match the commitment being verified.
    if pub_commit_arr != commitment.to_array() {
        return false;
    }

    // Strict pre-validation of curve encodings and scalar bounds so malformed
    // inputs return `false` cleanly without trapping in host functions.
    if !is_valid_g1_encoding(&a_arr, false)
        || !is_valid_g2_encoding(&b_arr, false)
        || !is_valid_g1_encoding(&c_arr, false)
        || !is_valid_fr(&pub_commit_arr)
        || !is_valid_fr(&pub_nullifier_arr)
    {
        return false;
    }

    let (ic0_bytes, ic1_bytes, ic2_bytes) = match (vk.ic.get(0), vk.ic.get(1), vk.ic.get(2)) {
        (Some(p0), Some(p1), Some(p2)) => (p0, p1, p2),
        _ => return false,
    };

    let bls = env.crypto().bls12_381();

    let a = G1Affine::from_bytes(BytesN::from_array(env, &a_arr));
    let b = G2Affine::from_bytes(BytesN::from_array(env, &b_arr));
    let c = G1Affine::from_bytes(BytesN::from_array(env, &c_arr));

    let alpha = G1Affine::from_bytes(vk.alpha_g1);
    let beta = G2Affine::from_bytes(vk.beta_g2);
    let gamma = G2Affine::from_bytes(vk.gamma_g2);
    let delta = G2Affine::from_bytes(vk.delta_g2);

    let ic0 = G1Affine::from_bytes(ic0_bytes);
    let ic1 = G1Affine::from_bytes(ic1_bytes);
    let ic2 = G1Affine::from_bytes(ic2_bytes);

    let s_commit = Fr::from_bytes(BytesN::from_array(env, &pub_commit_arr));
    let s_nullifier = Fr::from_bytes(BytesN::from_array(env, &pub_nullifier_arr));

    // vk_x = ic[0] + s_commit * ic[1] + s_nullifier * ic[2]
    let term1 = bls.g1_mul(&ic1, &s_commit);
    let term2 = bls.g1_mul(&ic2, &s_nullifier);
    let vk_x = bls.g1_add(&bls.g1_add(&ic0, &term1), &term2);

    // Groth16 pairing check:
    //   e(-A, B) * e(alpha, beta) * e(vk_x, gamma) * e(C, delta) == 1
    let neg_a = -a;

    let mut vp1 = Vec::new(env);
    vp1.push_back(neg_a);
    vp1.push_back(alpha);
    vp1.push_back(vk_x);
    vp1.push_back(c);

    let mut vp2 = Vec::new(env);
    vp2.push_back(b);
    vp2.push_back(beta);
    vp2.push_back(gamma);
    vp2.push_back(delta);

    bls.pairing_check(vp1, vp2)
}

/// Returns `true` if `a < b` as big-endian unsigned integers of equal length.
fn lt_be(a: &[u8], b: &[u8]) -> bool {
    for (x, y) in a.iter().zip(b.iter()) {
        if x < y {
            return true;
        }
        if x > y {
            return false;
        }
    }
    false
}

/// Validate a 48-byte big-endian BLS12-381 base-field element (`< p`).
fn is_valid_fp(bytes: &[u8]) -> bool {
    bytes.len() == 48 && lt_be(bytes, &BLS12_381_FP_MODULUS)
}

/// Validate a 32-byte big-endian BLS12-381 scalar-field element (`< r`).
fn is_valid_fr(bytes: &[u8; 32]) -> bool {
    lt_be(bytes, &BLS12_381_FR_MODULUS)
}

/// Validate an uncompressed 96-byte BLS12-381 G1 affine encoding.
fn is_valid_g1_encoding(bytes: &[u8; 96], allow_infinity: bool) -> bool {
    // Uncompressed encoding must not have compression or sort flags set.
    if (bytes[0] & 0xA0) != 0 {
        return false;
    }
    let is_infinity_flag = (bytes[0] & 0x40) != 0;
    let all_zero = bytes.iter().all(|&b| b == 0);
    if is_infinity_flag || all_zero {
        return allow_infinity && bytes[1..].iter().all(|&b| b == 0);
    }
    is_valid_fp(&bytes[0..48]) && is_valid_fp(&bytes[48..96])
}

/// Validate an uncompressed 192-byte BLS12-381 G2 affine encoding.
fn is_valid_g2_encoding(bytes: &[u8; 192], allow_infinity: bool) -> bool {
    if (bytes[0] & 0xA0) != 0 {
        return false;
    }
    let is_infinity_flag = (bytes[0] & 0x40) != 0;
    let all_zero = bytes.iter().all(|&b| b == 0);
    if is_infinity_flag || all_zero {
        return allow_infinity && bytes[1..].iter().all(|&b| b == 0);
    }
    is_valid_fp(&bytes[0..48])
        && is_valid_fp(&bytes[48..96])
        && is_valid_fp(&bytes[96..144])
        && is_valid_fp(&bytes[144..192])
}
