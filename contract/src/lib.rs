// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
//! The attestation contract.
//!
//! The code at CD2JEREWXPUMFY47U6A5RJ3PW7GZCNSKW222BHB7ZCFDF4TL3FZSC5GN on
//! testnet. Published here because the kit makes a claim about what it does,
//! that a run id cannot be recorded twice, and a claim about code nobody can
//! read is not a claim anyone can check. `npm run check:contract` fetches the
//! deployed code and compares its hash with the one this repository records,
//! so the source and the deployment are held together rather than asserted to
//! match.

#![no_std]
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, BytesN, Env};

// A conformance run is published as a page of results. Recording the hash of
// that page here is what lets a reader prove the page was not edited after the
// fact: the ledger holds the hash and the time it was recorded.

#[contracttype]
#[derive(Clone)]
pub struct Record {
    pub result_hash: BytesN<32>,
    pub recorded_at: u64,
}

#[contracterror]
#[derive(Copy, Clone, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    AlreadyRecorded = 1,
    NotFound = 2,
}

#[contract]
pub struct Attest;

#[contractimpl]
impl Attest {
    /// Records the hash of one conformance run. A run id can only be recorded
    /// once, so a published page cannot be quietly replaced by a later one.
    pub fn record(e: Env, run_id: BytesN<32>, result_hash: BytesN<32>) -> Result<u64, Error> {
        if e.storage().persistent().has(&run_id) {
            return Err(Error::AlreadyRecorded);
        }
        let at = e.ledger().timestamp();
        e.storage().persistent().set(&run_id, &Record { result_hash, recorded_at: at });
        Ok(at)
    }

    pub fn get(e: Env, run_id: BytesN<32>) -> Result<Record, Error> {
        e.storage().persistent().get(&run_id).ok_or(Error::NotFound)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::BytesN;

    #[test]
    fn records_once_and_reads_back() {
        let e = Env::default();
        let id = e.register(Attest, ());
        let c = AttestClient::new(&e, &id);

        let run = BytesN::from_array(&e, &[1u8; 32]);
        let hash = BytesN::from_array(&e, &[2u8; 32]);

        let at = c.record(&run, &hash);
        let got = c.get(&run);
        assert_eq!(got.result_hash, hash);
        assert_eq!(got.recorded_at, at);
    }

    #[test]
    fn refuses_any_second_record_and_keeps_the_first() {
        use soroban_sdk::testutils::{storage::Persistent, Ledger};

        let e = Env::default();
        e.ledger().set_timestamp(1_700_000_000);
        let id = e.register(Attest, ());
        let c = AttestClient::new(&e, &id);
        let run = BytesN::from_array(&e, &[3u8; 32]);
        let first = BytesN::from_array(&e, &[4u8; 32]);
        let other = BytesN::from_array(&e, &[5u8; 32]);

        assert!(matches!(c.try_get(&run), Err(Ok(Error::NotFound))));
        assert_eq!(c.record(&run, &first), 1_700_000_000);

        e.ledger().set_timestamp(1_800_000_000);
        assert!(matches!(c.try_record(&run, &other), Err(Ok(Error::AlreadyRecorded))));
        assert!(matches!(c.try_record(&run, &first), Err(Ok(Error::AlreadyRecorded))));
        assert_eq!(c.get(&run).result_hash, first);
        assert_eq!(c.get(&run).recorded_at, 1_700_000_000);

        // Persistent storage, which is archived when it expires and not deleted.
        // Asking for the lifetime of an entry that is not there panics.
        e.as_contract(&id, || {
            let _ = e.storage().persistent().get_ttl(&run);
        });
    }
}
