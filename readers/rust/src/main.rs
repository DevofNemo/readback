// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
//! A Readback subject written in Rust.
//!
//! It reads one fixture on stdin and prints one reply on stdout, so the
//! language boundary is a process boundary and this decoder is genuinely the
//! thing being measured.
//!
//! It covers the groups where the answer depends on how a language carries
//! numbers: 64-bit amounts, a price held as two integers, a sum that overflows,
//! and a 128-bit contract amount. For everything else it says so plainly rather
//! than guessing.

use serde::{Deserialize, Serialize};
use stellar_xdr::{
    AccountMergeResult, Asset, ClaimAtom, ClaimableBalanceId, HostFunction, Limits, MuxedAccount,
    OperationBody, OperationResult, OperationResultTr, PublicKey, ReadXdr, ScVal,
    TransactionEnvelope, TransactionResult, TransactionResultResult,
};

#[derive(Deserialize)]
struct Transaction {
    hash: String,
    envelope: String,
    result: String,
    #[serde(default)]
    meta: String,
    #[serde(default)]
    fee_meta: String,
}

#[derive(Deserialize)]
struct Request {
    shape: String,
    transactions: Vec<Transaction>,
}

#[derive(Serialize, Default)]
struct Reply {
    #[serde(skip_serializing_if = "Option::is_none")]
    value: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    absent: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    unsupported: Option<String>,
    // Whose gap it is. unsupported says the library has no surface for the
    // question; unasked says this adapter never put it, which is a fact about
    // the harness and must not be published under the library's name.
    #[serde(skip_serializing_if = "Option::is_none")]
    unasked: Option<String>,
}

fn value(v: serde_json::Value) -> Reply {
    Reply { value: Some(v), ..Default::default() }
}
fn absent(why: &str) -> Reply {
    Reply { absent: Some(why.to_string()), ..Default::default() }
}
fn unsupported(why: &str) -> Reply {
    Reply { unsupported: Some(why.to_string()), ..Default::default() }
}
fn unasked(why: &str) -> Reply {
    Reply { unasked: Some(why.to_string()), ..Default::default() }
}

fn envelope(t: &Transaction) -> TransactionEnvelope {
    TransactionEnvelope::from_xdr_base64(&t.envelope, Limits::none()).expect("envelope")
}

fn result(t: &Transaction) -> TransactionResult {
    TransactionResult::from_xdr_base64(&t.result, Limits::none()).expect("result")
}

/// The operations of a transaction, through whichever envelope arm it uses.
fn operations(env: &TransactionEnvelope) -> Vec<OperationBody> {
    let ops = match env {
        TransactionEnvelope::Tx(e) => e.tx.operations.to_vec(),
        TransactionEnvelope::TxV0(e) => e.tx.operations.to_vec(),
        TransactionEnvelope::TxFeeBump(e) => match &e.tx.inner_tx {
            stellar_xdr::FeeBumpTransactionInnerTx::Tx(inner) => inner.tx.operations.to_vec(),
        },
    };
    ops.into_iter().map(|o| o.body).collect()
}

fn first_op_result(res: &TransactionResult) -> Option<OperationResultTr> {
    use stellar_xdr::InnerTransactionResultResult as Inner;
    let ops = match &res.result {
        TransactionResultResult::TxSuccess(ops) | TransactionResultResult::TxFailed(ops) => ops,
        // A fee bump's operation results sit in the inner result.
        TransactionResultResult::TxFeeBumpInnerSuccess(pair)
        | TransactionResultResult::TxFeeBumpInnerFailed(pair) => match &pair.result.result {
            Inner::TxSuccess(ops) | Inner::TxFailed(ops) => ops,
            _ => return None,
        },
        _ => return None,
    };
    match ops.first()? {
        OperationResult::OpInner(tr) => Some(tr.clone()),
        _ => None,
    }
}

fn muxed_id(m: &MuxedAccount) -> Option<u64> {
    match m {
        MuxedAccount::MuxedEd25519(inner) => Some(inner.id),
        MuxedAccount::Ed25519(_) => None,
    }
}

/// The value of an i128, assembled from its signed high half and unsigned low
/// half. Reading the low half alone loses everything above 64 bits.
/// Spell an asset the way the ledger names it. The code is a fixed-width array
/// in the wire format, so a six-character code inside a twelve-byte field
/// arrives with six NULs attached; left on they read as a disagreement with
/// every other reader rather than as this adapter's own rendering.
fn asset_name(a: &Asset) -> String {
    let (code, issuer) = match a {
        Asset::Native => return "native".to_string(),
        Asset::CreditAlphanum4(c) => (
            String::from_utf8_lossy(&c.asset_code.0).to_string(),
            c.issuer.clone(),
        ),
        Asset::CreditAlphanum12(c) => (
            String::from_utf8_lossy(&c.asset_code.0).to_string(),
            c.issuer.clone(),
        ),
    };
    let PublicKey::PublicKeyTypeEd25519(key) = &issuer.0;
    format!(
        "{}:{}",
        code.trim_end_matches('\0'),
        stellar_strkey::ed25519::PublicKey(key.0)
    )
}

/// Render the claimed atoms of a fill. A pool is named by its L-strkey, the way
/// the ledger names it, not by the hex of the same 32 bytes.
fn filled(atoms: &[ClaimAtom]) -> Reply {
    let mut fills = Vec::with_capacity(atoms.len());
    for atom in atoms {
        let (kind, who, sold, amount) = match atom {
            ClaimAtom::OrderBook(a) => {
                let PublicKey::PublicKeyTypeEd25519(key) = &a.seller_id.0;
                (
                    "order_book",
                    format!("{}", stellar_strkey::ed25519::PublicKey(key.0)),
                    asset_name(&a.asset_sold),
                    a.amount_sold,
                )
            }
            ClaimAtom::LiquidityPool(a) => (
                "liquidity_pool",
                format!(
                    "{}",
                    stellar_strkey::Strkey::LiquidityPool(stellar_strkey::LiquidityPool(
                        a.liquidity_pool_id.0 .0
                    ))
                ),
                asset_name(&a.asset_sold),
                a.amount_sold,
            ),
            ClaimAtom::V0(a) => (
                "v0",
                format!("{}", stellar_strkey::ed25519::PublicKey(a.seller_ed25519.0)),
                asset_name(&a.asset_sold),
                a.amount_sold,
            ),
        };
        fills.push(format!("{kind}:{who}:{sold}:{amount}"));
    }
    value(serde_json::json!({
        "fills": fills,
        "trade_count": atoms.len(),
    }))
}

fn i128_value(v: &ScVal) -> Option<i128> {
    match v {
        ScVal::I128(parts) => Some(((parts.hi as i128) << 64) | (parts.lo as i128)),
        _ => None,
    }
}

fn answer(req: &Request) -> Reply {
    let txs = &req.transactions;
    if txs.is_empty() {
        return unsupported("the request carries no transactions");
    }

    match req.shape.as_str() {
        "A1" => {
            let ops = operations(&envelope(&txs[0]));
            match &ops[0] {
                OperationBody::Payment(p) => match muxed_id(&p.destination) {
                    Some(id) => value(serde_json::json!({ "subaccount_id": id.to_string() })),
                    None => absent("the destination does not decode as a muxed account"),
                },
                _ => absent("this operation is not a payment"),
            }
        }

        "A5" => {
            let ops = operations(&envelope(&txs[0]));
            match &ops[0] {
                OperationBody::AccountMerge(dest) => match muxed_id(dest) {
                    Some(id) => value(serde_json::json!({ "subaccount_id": id.to_string() })),
                    None => absent("the merge destination does not decode as a muxed account"),
                },
                _ => absent("this operation is not an account merge"),
            }
        }

        "B1" | "B2" => {
            let ops = operations(&envelope(&txs[0]));
            match &ops[0] {
                OperationBody::Payment(p) => {
                    value(serde_json::json!({ "stroops": p.amount.to_string() }))
                }
                _ => absent("this operation is not a payment"),
            }
        }

        "B3" => {
            let ops = operations(&envelope(&txs[0]));
            match &ops[0] {
                OperationBody::ManageSellOffer(o) => value(serde_json::json!({
                    "price_n": o.price.n,
                    "price_d": o.price.d,
                })),
                _ => absent("this operation is not a sell offer"),
            }
        }

        "B5" => {
            // i64 is not wide enough for the sum, which is the point of the
            // shape. i128 carries it without a wider-arithmetic library.
            let mut total: i128 = 0;
            for op in operations(&envelope(&txs[0])) {
                match op {
                    OperationBody::Payment(p) => total += p.amount as i128,
                    _ => return absent("an operation in this transaction is not a payment"),
                }
            }
            value(serde_json::json!({ "total_stroops": total.to_string() }))
        }

        "G3" => {
            let ops = operations(&envelope(&txs[0]));
            let invoke = match &ops[0] {
                OperationBody::InvokeHostFunction(op) => op,
                _ => return absent("this operation is not a host function invocation"),
            };
            let call = match &invoke.host_function {
                HostFunction::InvokeContract(call) => call,
                _ => return absent("this invocation does not call a contract"),
            };
            let called = call.function_name.to_utf8_string_lossy();
            for arg in call.args.iter() {
                if let Some(v) = i128_value(arg) {
                    return value(serde_json::json!({
                        "amount": v.to_string(),
                        "called": called,
                    }));
                }
            }
            absent("no i128 argument in this contract call")
        }

        "H1" => match first_op_result(&result(&txs[0])) {
            Some(OperationResultTr::AccountMerge(AccountMergeResult::Success(balance))) => {
                value(serde_json::json!({ "amount_stroops": balance.to_string() }))
            }
            Some(other) => absent(&format!("the result arm is {other:?}")),
            None => absent("the result carries no operation results"),
        },

        "H2" => {
            let res = result(&txs[0]);
            match &res.result {
                TransactionResultResult::TxFeeBumpInnerSuccess(pair)
                | TransactionResultResult::TxFeeBumpInnerFailed(pair) => value(serde_json::json!({
                    "inner_fee_charged": pair.result.fee_charged.to_string(),
                    "outer_fee_charged": res.fee_charged.to_string(),
                })),
                other => absent(&format!("the result arm is {other:?}, not a fee bump")),
            }
        }

        "H3" => match first_op_result(&result(&txs[0])) {
            Some(OperationResultTr::PathPaymentStrictSend(r)) => match r {
                stellar_xdr::PathPaymentStrictSendResult::Success(s) => filled(&s.offers),
                other => absent(&format!("the path payment did not succeed: {other:?}")),
            },
            Some(OperationResultTr::PathPaymentStrictReceive(r)) => match r {
                stellar_xdr::PathPaymentStrictReceiveResult::Success(s) => filled(&s.offers),
                other => absent(&format!("the path payment did not succeed: {other:?}")),
            },
            Some(OperationResultTr::ManageSellOffer(r)) => match r {
                stellar_xdr::ManageSellOfferResult::Success(s) => filled(&s.offers_claimed),
                other => absent(&format!("the offer did not succeed: {other:?}")),
            },
            Some(OperationResultTr::ManageBuyOffer(r)) => match r {
                stellar_xdr::ManageBuyOfferResult::Success(s) => filled(&s.offers_claimed),
                other => absent(&format!("the offer did not succeed: {other:?}")),
            },
            Some(OperationResultTr::CreatePassiveSellOffer(r)) => match r {
                stellar_xdr::ManageSellOfferResult::Success(s) => filled(&s.offers_claimed),
                other => absent(&format!("the offer did not succeed: {other:?}")),
            },
            Some(other) => unasked(&format!("this adapter does not read trades from {}", other.name())),
            None => absent("the result carries no operation results"),
        },

        "H6" => match first_op_result(&result(&txs[0])) {
            Some(OperationResultTr::CreateClaimableBalance(r)) => match r {
                stellar_xdr::CreateClaimableBalanceResult::Success(id) => {
                    let ClaimableBalanceId::ClaimableBalanceIdTypeV0(hash) = id;
                    let encoded: String = format!("{}", stellar_strkey::ClaimableBalance::V0(hash.0));
                    value(serde_json::json!({ "balance_id": encoded }))
                }
                other => absent(&format!("the creation did not succeed: {other:?}")),
            },
            Some(other) => absent(&format!("the result arm is {other:?}")),
            None => absent("the result carries no operation results"),
        },

        _ => unasked("this adapter asks this reader about amounts, results and muxed accounts only"),
    }
}

/// Decode every XDR blob in a fixture and encode it again, byte for byte.
///
/// This is the half of the request for proposals' first acceptance check that
/// can be answered without stellar-core: an entry that does not survive a
/// round trip through the canonical Rust implementation is not a faithful
/// recording of anything, whatever the rest of this kit then concludes from
/// it. The other half, agreement with stellar-core's own golden files, needs
/// a core binary and is recorded as a limit rather than claimed.
///
/// Decoding is strict: stellar-xdr rejects trailing bytes and unknown union
/// arms, so a blob that decodes at all decoded as the type it claims to be.
fn round_trip(req: &Request) -> Reply {
    use stellar_xdr::{Limits, ReadXdr, WriteXdr};

    let mut checked = 0usize;
    let mut failures: Vec<String> = Vec::new();

    for tx in &req.transactions {
        let mut blobs: Vec<(&str, &String)> = vec![
            ("envelope", &tx.envelope),
            ("result", &tx.result),
        ];
        if !tx.meta.is_empty() {
            blobs.push(("meta", &tx.meta));
        }
        if !tx.fee_meta.is_empty() {
            blobs.push(("fee_meta", &tx.fee_meta));
        }

        for (name, blob) in blobs {
            let outcome = match name {
                "envelope" => stellar_xdr::TransactionEnvelope::from_xdr_base64(
                    blob, Limits::none(),
                )
                .and_then(|v| v.to_xdr_base64(Limits::none())),
                "result" => stellar_xdr::TransactionResult::from_xdr_base64(
                    blob, Limits::none(),
                )
                .and_then(|v| v.to_xdr_base64(Limits::none())),
                "meta" => stellar_xdr::TransactionMeta::from_xdr_base64(blob, Limits::none())
                    .and_then(|v| v.to_xdr_base64(Limits::none())),
                _ => stellar_xdr::LedgerEntryChanges::from_xdr_base64(blob, Limits::none())
                    .and_then(|v| v.to_xdr_base64(Limits::none())),
            };
            match outcome {
                Err(e) => failures.push(format!("{}/{name}: {e}", tx.hash)),
                Ok(again) if &again != blob => failures.push(format!(
                    "{}/{name}: re-encoded to {} bytes of base64, not the {} it came from",
                    tx.hash,
                    again.len(),
                    blob.len()
                )),
                Ok(_) => checked += 1,
            }
        }
    }

    if failures.is_empty() {
        value(serde_json::json!({
            "round_trips": true,
            "blobs_checked": checked,
        }))
    } else {
        value(serde_json::json!({
            "round_trips": false,
            "blobs_checked": checked,
            "failures": failures,
        }))
    }
}

fn main() {
    // One flag, because this binary has one other job: proving that the bytes
    // in a fixture survive the canonical Rust implementation unchanged.
    let round = std::env::args().any(|a| a == "--round-trip");

    let req: Request = match serde_json::from_reader(std::io::stdin()) {
        Ok(r) => r,
        Err(e) => {
            println!("{}", serde_json::to_string(&unsupported(&format!("could not read the request: {e}"))).unwrap());
            return;
        }
    };
    let reply = if round { round_trip(&req) } else { answer(&req) };
    println!("{}", serde_json::to_string(&reply).unwrap());
}
