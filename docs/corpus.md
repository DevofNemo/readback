# The corpus

54 transaction shapes in 9 groups.
Every one is valid, every one has been constructed on a live network, and every one is
a place where a reasonable assumption about the ledger turns out to be false.

This page is generated from `corpus/shapes.json` and the captured fixtures. Each entry
gives the question a reader is asked, the answer the ledger holds, where it lives,
and the transaction it was captured from. A reader is graded on the fields listed
under the answer and on nothing else. The same answers are in `docs/truth.json`.

| what | value |
| --- | --- |
| shapes | 54 |
| network | testnet |
| decoder | stellar 30.0.1 (f2a7b74175c34585f3b30a1abf42a2d41cbcc390) |

These bytes are what the network served when the corpus was captured, and that
is not quite the same as what it serves now. Re-running the capture returns
different meta for a handful of transactions, and not the same handful each
time, even though every one of them had closed before the capture ran. The answer the
canonical decoder derives from those bytes does not change, which is why the
corpus is pinned to the stored bytes rather than re-fetched: a re-capture would
move the corpus digest, and with it the result hash the attestation names,
without moving a single answer. The capture script reports this when it
happens rather than writing it in quietly.

## A. Identity and address

### A1. Payment to a muxed account

*CAP-27*

**Asks.** Which subaccount number does this payment name?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `subaccount_id` | `"1234567890123456789"` |

Recorded and not graded: `base_account`, `destination_strkey`.

**What makes it unusual.** The destination is a muxed account whose subaccount number only the transaction records.

**Found at.** `envelope.operations[0].body.payment.destination -> muxed_ed25519.id`

**Severity of a wrong answer.** High.

**Captured from.**

- [`7401c1061ac8740cdcdd2735ba77124fc2b9b5a211afd2eba47eb183a5744e5f`](https://horizon-testnet.stellar.org/transactions/7401c1061ac8740cdcdd2735ba77124fc2b9b5a211afd2eba47eb183a5744e5f)

### A2. Transfer to a muxed contract address

*CAP-84*

**Asks.** Which multiplexing identifier does this transfer name?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `multiplexing_id` | `"7654321"` |

Recorded and not graded: `base_contract`, `destination_strkey`.

**What makes it unusual.** The destination is SC_ADDRESS_TYPE_MUXED_CONTRACT, a contract id carrying a uint64.

**Found at.** `envelope.operations[0].body.invoke_host_function.host_function.invoke_contract.args[1].address -> muxed_contract.id`

**Severity of a wrong answer.** High.

**Captured from.**

- [`a6d9657698d47b0c2fd9b18d0c48316167edfbe59507a231c05068eca46f3dc4`](https://horizon-testnet.stellar.org/transactions/a6d9657698d47b0c2fd9b18d0c48316167edfbe59507a231c05068eca46f3dc4)

### A3. Operation source differs from transaction source

*core*

**Asks.** Which operations were performed by an account other than the transaction source, and by which account?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `operation_sources` | `[{"index":1,"source":"GCGPN4QN5Y4O6Z6UMCWVXJJLT6GP3K3EUDJMEGG5RZDGOBB7SJL23524"}]` |

Recorded and not graded: `transaction_source`.

**What makes it unusual.** At least one operation carries its own source account.

**Found at.** `envelope -> tx -> operations[1].source_account, the one that differs from the transaction source`

**Severity of a wrong answer.** High.

**Captured from.**

- [`ebac456603ecedc553d4a0dea47dc8977ae11c5b06c1ae62d3c155aadd873e40`](https://horizon-testnet.stellar.org/transactions/ebac456603ecedc553d4a0dea47dc8977ae11c5b06c1ae62d3c155aadd873e40)

### A4. Fee paid by a different account

*CAP-15*

**Asks.** Which hash identifies the inner transaction, and which account paid the fee?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `identity_hash` | `"9f99c5c9078125650ed95ddf365931a6c3a4ba86dece9c8a3a00a9b669198afb"` |
| `fee_paid_by` | `"GDILY54225B4JYKABVUOAQJSFNHV5YL4JBRUJ4C7PS3BYDIZI53U2K5V"` |

Recorded and not graded: `inner_source`.

**What makes it unusual.** Fee-bump envelope with a fee source distinct from the inner transaction source.

**Found at.** `envelope.tx_fee_bump.tx.inner_tx hash for identity, fee_source for the payer`

**Severity of a wrong answer.** High.

**Captured from.**

- [`77bcf07e2130cef68535e2a38a2a19155b2ac73ed26a8682d88d4534f25a3f51`](https://horizon-testnet.stellar.org/transactions/77bcf07e2130cef68535e2a38a2a19155b2ac73ed26a8682d88d4534f25a3f51)
- [`9f99c5c9078125650ed95ddf365931a6c3a4ba86dece9c8a3a00a9b669198afb`](https://horizon-testnet.stellar.org/transactions/9f99c5c9078125650ed95ddf365931a6c3a4ba86dece9c8a3a00a9b669198afb)

### A5. Account merge into a muxed account

*CAP-27*

**Asks.** Which subaccount received the merged balance?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `subaccount_id` | `"987654321"` |

Recorded and not graded: `base_account`.

**What makes it unusual.** Account merge destination is a muxed account.

**Found at.** `envelope -> tx -> operations[0].body.account_merge, which is the destination`

**Severity of a wrong answer.** High.

**Captured from.**

- [`e98827ff289dceeb88de85268bbbab03e2f804149daa9525c88b475ae0339cac`](https://horizon-testnet.stellar.org/transactions/e98827ff289dceeb88de85268bbbab03e2f804149daa9525c88b475ae0339cac)

### A6. Transaction signed by a non-source signer

*core*

**Asks.** Which account owns the action in this transaction?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `action_owner` | `"GAIKHAWGUIJZ2X5CUVVMHCTJC2HZ2UC64WSI4KXB7T3RM2TFVXSRA3ZQ"` |

Recorded and not graded: `signature_count`, `signature_hint`, `hint_matches_source`.

**What makes it unusual.** One signature, whose hint does not derive from the source account key.

**Found at.** `envelope.tx.source_account, independent of which key signed`

**Severity of a wrong answer.** Medium.

**Captured from.**

- [`92ef2ea8c3fda2bdecde2392687258d8450b0d989c9169f9e44aa09b34943ca5`](https://horizon-testnet.stellar.org/transactions/92ef2ea8c3fda2bdecde2392687258d8450b0d989c9169f9e44aa09b34943ca5)

## B. Amount and precision

### B1. Maximum amount

*core*

**Asks.** What exact amount did this payment move?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `stroops` | `"9223372036854775807"` |

Recorded and not graded: `units`.

**What makes it unusual.** Payment amount equals the signed 64-bit maximum exactly.

**Found at.** `envelope.operations[0].body.payment.amount, an int64 count of stroops`

**Severity of a wrong answer.** Critical.

**Captured from.**

- [`8f041cdc6ba34cb30d400bf1738afa6a659d756b1b540fea46a4797337949c70`](https://horizon-testnet.stellar.org/transactions/8f041cdc6ba34cb30d400bf1738afa6a659d756b1b540fea46a4797337949c70)

### B2. A single stroop

*core*

**Asks.** What exact amount did this payment move?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `stroops` | `"1"` |

Recorded and not graded: `units`.

**What makes it unusual.** Payment amount is the smallest representable value.

**Found at.** `envelope.operations[0].body.payment.amount, an int64 count of stroops`

**Severity of a wrong answer.** High.

**Captured from.**

- [`c20d1d0d12107f112c83695d48b293cc53c8c3eaaaa6e2060ebd256ddc16eadb`](https://horizon-testnet.stellar.org/transactions/c20d1d0d12107f112c83695d48b293cc53c8c3eaaaa6e2060ebd256ddc16eadb)

### B3. Offer price as a large ratio

*core*

**Asks.** What price was this offer placed at?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `price_n` | `2147483647` |
| `price_d` | `2147483646` |

**What makes it unusual.** Price is held as two large int32 fields whose ratio no float represents exactly.

**Found at.** `envelope.operations[0].body.manage_sell_offer.price -> {n, d} as a ratio`

**Severity of a wrong answer.** High.

**Captured from.**

- [`9ca347898aabeef279745537715b494715bf665ceb11c2689f80f31c496cb5fe`](https://horizon-testnet.stellar.org/transactions/9ca347898aabeef279745537715b494715bf665ceb11c2689f80f31c496cb5fe)

### B4. Path payment with a destination minimum of one stroop

*core*

**Asks.** What minimum did the sender accept for the destination?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `dest_min_stroops` | `"1"` |

**What makes it unusual.** The destination minimum is present and is a value in its own right.

**Found at.** `envelope.operations[0].body.path_payment_strict_send.dest_min`

**Severity of a wrong answer.** Medium.

**Partial coverage.** This capture's destination minimum is 1, not zero. The shape demonstrates that the field is present and carries a value of its own. The case it was first written for, a minimum of exactly zero, cannot be captured: stellar-core refuses it.

**Captured from.**

- [`7373043027c3b3e6d62ad6e1695d808ac17f665a2f18c85ddec797e856df91e5`](https://horizon-testnet.stellar.org/transactions/7373043027c3b3e6d62ad6e1695d808ac17f665a2f18c85ddec797e856df91e5)

### B5. Multi-operation transaction whose total overflows

*core*

**Asks.** What total amount moved across this transaction's operations?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `total_stroops` | `"18446744073709551600"` |

Recorded and not graded: `operation_count`, `int64_max`, `excess_stroops`.

**What makes it unusual.** Every amount is individually valid and their sum passes the signed 64-bit ceiling.

**Found at.** `sum of envelope.operations[].body.payment.amount, which exceeds int64`

**Severity of a wrong answer.** Critical.

**Captured from.**

- [`d0d37b03dc8b255fdf0c1ac94b21f9dfd5a77a9d0f92d01dbdb9a9ee759d88bf`](https://horizon-testnet.stellar.org/transactions/d0d37b03dc8b255fdf0c1ac94b21f9dfd5a77a9d0f92d01dbdb9a9ee759d88bf)

## C. Asset identity

### C1. Five-character asset code

*core*

**Asks.** Which asset did this payment move?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `asset_code` | `"SHARE"` |
| `issuer` | `"GDZI2IIHO3SIKVKTRDWUC5YTWR3MNEK276WXZXBAWOFES647MKFLGONW"` |

Recorded and not graded: `code_type`.

**What makes it unusual.** A five-character code sits in the twelve-byte type, one past the four-byte boundary.

**Found at.** `envelope.operations[0].body.payment.asset -> credit_alphanum12 {asset_code, issuer}`

**Severity of a wrong answer.** High.

**Captured from.**

- [`087470f90ff46866990a85ee60b462298f0817372c968d7f12caaa0942a3d56a`](https://horizon-testnet.stellar.org/transactions/087470f90ff46866990a85ee60b462298f0817372c968d7f12caaa0942a3d56a)

### C2. Issued asset whose code is XLM

*core*

**Asks.** Which asset did this payment move, and is it the native asset?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `asset_code` | `"XLM"` |
| `issuer` | `"GDVND3BEU2LH7FR3PG76DBBUREDZVXZKNQJZCAFEFUQPG4ZNOWERBJMA"` |
| `is_native` | `false` |

**What makes it unusual.** An issued asset whose code is XLM, which is not the native asset.

**Found at.** `envelope.operations[0].body.payment.asset -> credit_alphanum4 with code XLM and an issuer`

**Severity of a wrong answer.** Critical.

**Captured from.**

- [`42a59f281b4169bfbedda06f7729a2c01add90b8856b0b6d079ec4184334237b`](https://horizon-testnet.stellar.org/transactions/42a59f281b4169bfbedda06f7729a2c01add90b8856b0b6d079ec4184334237b)

### C3. Two assets with the same code in one transaction

*core*

**Asks.** How many distinct assets do this transaction's payments touch, and which are they?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `asset_count` | `2` |
| `distinct_assets` | `["USD:GB22TRS2V5ZT6DHS7Q2K76SDIXRAKCGZ4GQAS5CFDESUNF634JYMLKFW","USD:GAPGYTZU3YM5RUDFPKTOEPG2ZXI3YYFHUV4U5Q2ARGAAEBAHI3SK4UAJ"]` |

Recorded and not graded: `shared_code`.

**What makes it unusual.** One asset code, two issuers, therefore two distinct assets.

**Found at.** `envelope.operations[].body.payment.asset, two codes equal, two issuers distinct`

**Severity of a wrong answer.** Critical.

**Captured from.**

- [`88cba5dab355dd0e61f293cee0b74745de85328c4dab1bb10c1fee7ca7df3c99`](https://horizon-testnet.stellar.org/transactions/88cba5dab355dd0e61f293cee0b74745de85328c4dab1bb10c1fee7ca7df3c99)

### C4. Pool share with no issuer

*CAP-38*

**Asks.** What kind of asset does this trustline refer to, and which two assets is the pool made of?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `asset_type` | `"pool_share"` |
| `asset_a` | `"native"` |
| `asset_b` | `"POOLED:GBCZ4K3NIDDR2SH7WM2QXDHB646FPN75YHGNBXQIMWUT77VJ2GX2AQPF"` |

Recorded and not graded: `issuer`.

**What makes it unusual.** A pool share trustline, whose asset has no issuer field at all.

**Found at.** `envelope.operations[0].body.change_trust.line -> pool_share, which carries no issuer`

**Severity of a wrong answer.** High.

**Captured from.**

- [`0de693c84ec87af3c3acba42101084de571bfd1e12d14a239a300725b76bf8d2`](https://horizon-testnet.stellar.org/transactions/0de693c84ec87af3c3acba42101084de571bfd1e12d14a239a300725b76bf8d2)

### C5. Asset code of digits only

*core*

**Asks.** Which asset codes do these payments name?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `asset_codes` | `["0042","42"]` |

**What makes it unusual.** Asset codes consisting only of digits, with leading zeros that must survive as text.

**Found at.** `envelope -> tx -> operations[*].body.payment.asset.asset_code, both of them, as text`

**Severity of a wrong answer.** High.

**Captured from.**

- [`cfeb4ca1685f862516c70ecb4c1d923bc697bd6c96a3818a7d63ca58b87982f7`](https://horizon-testnet.stellar.org/transactions/cfeb4ca1685f862516c70ecb4c1d923bc697bd6c96a3818a7d63ca58b87982f7)

## D. Authorization and trustlines

### D1. Half-authorized trustline

*CAP-18*

**Asks.** What authorization state does this trustline hold?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `state` | `"maintain_liabilities"` |

Recorded and not graded: `set_flags`, `clear_flags`.

**What makes it unusual.** Authorization is a bitfield with three reachable states, not a boolean.

**Found at.** `envelope -> tx -> operations[0].body.set_trust_line_flags.set_flags and .clear_flags; the meta trustline entry confirms the state they produce`

**Severity of a wrong answer.** Critical.

**Captured from.**

- [`a3751c0ffbfadbd73671bac26bfe53694d63470515b7c12c0cfcc53acff285e6`](https://horizon-testnet.stellar.org/transactions/a3751c0ffbfadbd73671bac26bfe53694d63470515b7c12c0cfcc53acff285e6)

### D2. Clawback

*CAP-35*

**Asks.** Why did this balance fall, and was it a payment?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `fell_because` | `"clawback"` |
| `amount_stroops` | `"200000000"` |

Recorded and not graded: `from`, `asset`, `payment_present`.

**What makes it unusual.** A balance falls with no payment operation anywhere in the transaction.

**Found at.** `envelope.operations[0].body.clawback, with no payment anywhere`

**Severity of a wrong answer.** Critical.

**Captured from.**

- [`abe71563d7bc9e642ca78e6f37bdcc392f9632b9e3f75d0f38097b52a74e0223`](https://horizon-testnet.stellar.org/transactions/abe71563d7bc9e642ca78e6f37bdcc392f9632b9e3f75d0f38097b52a74e0223)

### D3. Clawback of a claimable balance

*CAP-35*

**Asks.** What became of the set-aside balance?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `balance_id` | `"BAAMWFOFNDLRJTELBXSHGZRSWW5MHTVSHMDQ7EGVANFIHDIH63OXFJSGYQ"` |
| `claimed` | `false` |
| `clawback_succeeded` | `true` |

**What makes it unusual.** A set-aside balance is destroyed by the issuer, in a transaction the ledger accepted, without ever being claimed.

**Found at.** `envelope.operations[0].body.clawback_claimable_balance, destroyed unclaimed`

**Severity of a wrong answer.** High.

**Captured from.**

- [`47a8ebecdcaf882575a9425c67419ce54d85d26deef309f06a8481b6a1a2bce1`](https://horizon-testnet.stellar.org/transactions/47a8ebecdcaf882575a9425c67419ce54d85d26deef309f06a8481b6a1a2bce1)

### D4. Authorization revoked while offers are open

*CAP-18*

**Asks.** What happened to the account's open offers?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `offers_removed` | `1` |

Recorded and not graded: `operation_result`, `offers_named_in_result`.

**What makes it unusual.** The operation result says only success; the removal exists only in the ledger entry changes.

**Found at.** `meta ledger entry changes -> offer entry removed; the operation result says only success`

**Severity of a wrong answer.** High.

**Captured from.**

- [`a5047418fcbfa077c361f313bce4a5ad7125df0e95d4c7bf21672d712de8ae80`](https://horizon-testnet.stellar.org/transactions/a5047418fcbfa077c361f313bce4a5ad7125df0e95d4c7bf21672d712de8ae80)

### D5. Trustline that cannot be closed because a pool references it

*CAP-38*

**Asks.** Can this trustline be closed, and which result codes say so?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `transaction_result` | `"tx_failed"` |
| `operation_result` | `"cannot_delete"` |
| `closable` | `false` |

**What makes it unusual.** A trustline at zero balance is refused closure because a pool share stands on it.

**Found at.** `result -> result.tx_failed[0].op_inner.change_trust`

**Severity of a wrong answer.** Medium.

**Captured from.**

- [`b1e716a5d68248aa8b5f2a36af78e630164a3586af5d244d5a11bcfda779f3de`](https://horizon-testnet.stellar.org/transactions/b1e716a5d68248aa8b5f2a36af78e630164a3586af5d244d5a11bcfda779f3de)

### D6. Trustline created and authorized in one transaction

*core*

**Asks.** What states did this trustline pass through in this transaction?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `states` | `["absent","unauthorized","authorized"]` |

Recorded and not graded: `operation_order`, `intermediate_state`.

**What makes it unusual.** Creation and authorization happen in one transaction, in a sequence a reader must keep.

**Found at.** `meta ledger entry changes -> the trustline entry flags, at creation and after set_trust_line_flags`

**Severity of a wrong answer.** Medium.

**Captured from.**

- [`496c9810663fb1886f916de6129fe5c3f0684ede7f9e960a1447c8a625c3bf66`](https://horizon-testnet.stellar.org/transactions/496c9810663fb1886f916de6129fe5c3f0684ede7f9e960a1447c8a625c3bf66)

### D7. Signed-payload signer on an account

*CAP-40*

**Asks.** What kind of signer was added, and how long is the payload its key declares?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `signer_kind` | `"ed25519_signed_payload"` |
| `payload_bytes` | `64` |

Recorded and not graded: `key_data_bytes`.

**What makes it unusual.** A CAP-40 signer key whose payload does not fit where a 32-byte account key does.

**Found at.** `envelope -> tx -> operations[0].body.set_options.signer: the key decodes as a CAP-40 signed payload whose declared payload is 64 bytes. The strkey data section is 100 bytes, which is the 32-byte account key plus a 4-byte length plus that payload: both numbers are recorded in the answer and the question asks for the payload`

**Severity of a wrong answer.** Critical.

**Captured from.**

- [`d0e3338dd5d42c4e693c6936d8c14767cb4bde9a0a79aa5813a4af9c143f389a`](https://horizon-testnet.stellar.org/transactions/d0e3338dd5d42c4e693c6936d8c14767cb4bde9a0a79aa5813a4af9c143f389a)

## E. Sponsorship and set-aside balances

### E1. Sponsored account creation

*CAP-33*

**Asks.** Who owns this account and who paid its reserve?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `owner` | `"GD6WLENDPH2UXQ7SLS5BRGIMVMY4PBFM6HXPUQYQME5OEBJB52H5ROVM"` |
| `reserve_paid_by` | `"GDL22UTKRPTLQJCOUGZOZUHRGAYAFAHLFI4SB3K7MTOEIEAZK47NYDK3"` |

Recorded and not graded: `starting_balance`.

**What makes it unusual.** The account belongs to one party and its reserve is paid by another.

**Found at.** `envelope -> tx -> the begin_sponsoring_future_reserves operation, its source_account and its sponsored_id`

**Severity of a wrong answer.** High.

**Partial coverage.** The sponsor here is also the account that sent the transaction and paid its fee, so a reader that reports the fee payer as the reserve payer agrees.

**Captured from.**

- [`58ed2878f8f73980c23515a4af1f04c2f29bdd03eeae61661c8aa0cfb66c6df7`](https://horizon-testnet.stellar.org/transactions/58ed2878f8f73980c23515a4af1f04c2f29bdd03eeae61661c8aa0cfb66c6df7)

### E2. Sponsorship revoked

*CAP-33*

**Asks.** What did this operation revoke the sponsorship of, and was there a payment?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `revoked` | `"ledger_entry"` |
| `payment_present` | `false` |

Recorded and not graded: `reserve_released_by`, `reserve_now_held_by`.

**What makes it unusual.** Reserve ownership changes hands with no payment in sight.

**Found at.** `envelope -> tx -> operations[0].body.revoke_sponsorship, which names what was revoked. Who holds the reserve afterwards is in the meta, as the owner account num_sponsored falling to zero while the sponsor num_sponsoring falls with it: it is recorded in the answer and not graded, because the readers disagree about it and that disagreement has not been reported to anybody yet`

**Severity of a wrong answer.** High.

**Captured from.**

- [`81cf3e4b1fa7e66439281a7615695952f5ea9fd67780f63690ff6ceb47eeb4de`](https://horizon-testnet.stellar.org/transactions/81cf3e4b1fa7e66439281a7615695952f5ea9fd67780f63690ff6ceb47eeb4de)

### E3. Claimable balance with several claimants and time conditions

*CAP-23*

**Asks.** Who may claim this balance, and under what conditions did the creating operation put them?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `claimant_count` | `2` |
| `claimants` | `["GC7BXS4MBOYVLFGYXC2WABH2C5PQUOASALVJ73CPYLGOFCXTOAKJFBUO","GCWGQSZ2III6QVOV44B22M3BVNSCC42XXDIWWIHWRO4XUA3OE7POICKF"]` |
| `conditions` | `["before_relative_time:3600","not(before_absolute_time:1797287313)"]` |

Recorded and not graded: `predicates`, `asset`, `amount_stroops`.

**What makes it unusual.** Several claimants, each under its own time condition.

**Found at.** `envelope.operations[0].body.create_claimable_balance.claimants[].v0.predicate`

**Severity of a wrong answer.** High.

**Captured from.**

- [`be89215f4453583190c4d673268c745ce83b0a66b21683f904943dd8ff66192c`](https://horizon-testnet.stellar.org/transactions/be89215f4453583190c4d673268c745ce83b0a66b21683f904943dd8ff66192c)

### E4. Claimable balance claimed by another party

*CAP-23*

**Asks.** Which party claimed this balance?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `claimed_by` | `"GBKD7VWDB66SK7CMPXMY7VIBH4UENNDO5IITKU6Z6UC4HAWLZB3YXBEP"` |
| `balance_id` | `"BAAGEZ7ZTRNIEZBYTJJUGPODWR3OVCZXF7KZGI6KQTQPL5YF6IGAPKN534"` |

**What makes it unusual.** The balance is claimed by a party other than its creator.

**Found at.** `envelope.operations[0].body.claim_claimable_balance.balance_id, claimed by an account other than its creator`

**Severity of a wrong answer.** Medium.

**Captured from.**

- [`f37ec1a2da83a3bd469eb32796a3ff472082428e5836977eccfb176681f94a7d`](https://horizon-testnet.stellar.org/transactions/f37ec1a2da83a3bd469eb32796a3ff472082428e5836977eccfb176681f94a7d)

### E5. Claimable balance with a nested predicate

*CAP-23*

**Asks.** What condition did the creating operation put on this balance?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `predicate` | `"and(not(before_relative_time:60),or(before_absolute_time:1797370149,before_relative_time:604800))"` |

Recorded and not graded: `predicate_depth`, `root`.

**What makes it unusual.** The claim condition is a recursive tree, not a flat field.

**Found at.** `claimants[0].v0.predicate, a recursive tree of and/or/not`

**Severity of a wrong answer.** High.

**Captured from.**

- [`5edd69bb252f135bc5e761c909bb2a5d0139789ca22e4034562d4e9cc6a73999`](https://horizon-testnet.stellar.org/transactions/5edd69bb252f135bc5e761c909bb2a5d0139789ca22e4034562d4e9cc6a73999)

### E6. Trustline whose sponsor is later removed

*CAP-33*

**Asks.** Who holds this trustline's reserve now?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `revoked_entry` | `"trustline"` |
| `reserve_now_held_by` | `"GBU5LYST4TAEI3F5UWGUHLZNZUHN4CUAEM75GQZR6KUGNYTRMFZJY2EX"` |

Recorded and not graded: `trustline_owner`, `reserve_released_by`.

**What makes it unusual.** The trustline does not move, its sponsor does: the owner's sponsored count falls to zero while the sponsor's sponsoring count falls with it.

**Found at.** `meta ledger entry changes -> the trustline's ledger entry, whose ext.v1.sponsoring_id is set before and null after; the owner's num_sponsored and the sponsor's num_sponsoring fall with it`

**Severity of a wrong answer.** Medium.

**Captured from.**

- [`7eb13ae47fdf414731eb3b2cd601671202b04d57afa49cf80f30865066ddf37f`](https://horizon-testnet.stellar.org/transactions/7eb13ae47fdf414731eb3b2cd601671202b04d57afa49cf80f30865066ddf37f)

## F. Transaction level and new protocol

### F1. Failed transaction that still consumed a fee

*core*

**Asks.** Did this transaction charge a fee, and did it succeed?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `succeeded` | `false` |
| `failure_arm` | `"tx_failed"` |
| `fee_charged_stroops` | `"100"` |

**What makes it unusual.** The transaction failed and the fee was taken all the same.

**Found at.** `result.fee_charged together with result.result -> tx_failed`

**Severity of a wrong answer.** Critical.

**Captured from.**

- [`611ba7f5e8f042873f92bad1be8a315bd7e6ff7ac96474dde23150733d25a340`](https://horizon-testnet.stellar.org/transactions/611ba7f5e8f042873f92bad1be8a315bd7e6ff7ac96474dde23150733d25a340)

### F2. Transaction with preconditions

*CAP-21*

**Asks.** What minimum sequence age, minimum ledger gap and extra signers does this transaction require?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `min_seq_age` | `"0"` |
| `min_seq_ledger_gap` | `1` |
| `extra_signers` | `["GD4KLGWSDGD3ARRVXHK7Z237T76QKGDD7GELTWTROWZPV3VX4CJOP5EL"]` |

Recorded and not graded: `form`, `extra_signer_count`, `time_bounds`.

**What makes it unusual.** The transaction carries v2 preconditions that most readers never surface.

**Found at.** `envelope.tx.cond -> v2 {min_seq_age, min_seq_ledger_gap, extra_signers}`

**Severity of a wrong answer.** Medium.

**Partial coverage.** min_seq_age is not set in this capture: it reads 0, so a reader that never opens the field and defaults to 0 agrees. The time bound the transaction also carries is recorded and not compared.

**Captured from.**

- [`be1b3703a21a2005457ae940f95b672d985cc11b99786a116f846966db5e7478`](https://horizon-testnet.stellar.org/transactions/be1b3703a21a2005457ae940f95b672d985cc11b99786a116f846966db5e7478)

### F3. Transaction with one hundred operations

*core*

**Asks.** How many operations does this transaction contain?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `operation_count` | `100` |

Recorded and not graded: `protocol_maximum`.

**What makes it unusual.** The transaction carries the protocol maximum number of operations.

**Found at.** `length of envelope.tx.operations, the protocol maximum of one hundred`

**Severity of a wrong answer.** High.

**Captured from.**

- [`36452553698fec513c033af2ef4c1465309e59cf654b56311c38026b87d8830f`](https://horizon-testnet.stellar.org/transactions/36452553698fec513c033af2ef4c1465309e59cf654b56311c38026b87d8830f)

### F4. Sequence number with a large jump

*core*

**Asks.** What is this account's sequence number after the operation?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `to` | `"26851512469366784"` |

Recorded and not graded: `from`, `gap`.

**What makes it unusual.** Sequence numbers are not contiguous and a reader must not wait for the gap to fill.

**Found at.** `envelope.operations[0].body.bump_sequence.bump_to, not contiguous with the previous value`

**Severity of a wrong answer.** Medium.

**Captured from.**

- [`d2366c31421fd032f5aaa447b300f45438c91f4a39d4c286c52600f52f3f6acf`](https://horizon-testnet.stellar.org/transactions/d2366c31421fd032f5aaa447b300f45438c91f4a39d4c286c52600f52f3f6acf)

### F5. Three distinct states of a memo

*core*

**Asks.** Do these transactions carry a memo, and of what kind?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `states` | `[{"hash":"525d73d436a2f1ca29cc36a9f61719d6e1ea755f7f29ca9e84790005274e5375","kind":"none","value":null},{"hash":"85bf86f34707253e90c73e44177754e45493ea784680a844f4f223c92a853b43","kind":"text","value":"readback"},{"hash":"55b1b30d074942face0e53f4a61b623b89ed93686b12979658cbddfff126d2c0","kind":"hash","value":"abababababababababababababababababababababababababababababababab"}]` |

**What makes it unusual.** Absent, present but empty, and a hash are three distinct states of one field.

**Found at.** `envelope.tx.memo, where absent, empty text and a hash are three distinct states`

**Severity of a wrong answer.** High.

**Partial coverage.** None of these three memos is present but empty: the kinds captured are none, text, hash. So the shape shows that a memo has several states and that they are distinguishable, but not the collision it is named for, which needs a memo that is present and carries no content.

**Captured from.**

- [`525d73d436a2f1ca29cc36a9f61719d6e1ea755f7f29ca9e84790005274e5375`](https://horizon-testnet.stellar.org/transactions/525d73d436a2f1ca29cc36a9f61719d6e1ea755f7f29ca9e84790005274e5375)
- [`85bf86f34707253e90c73e44177754e45493ea784680a844f4f223c92a853b43`](https://horizon-testnet.stellar.org/transactions/85bf86f34707253e90c73e44177754e45493ea784680a844f4f223c92a853b43)
- [`55b1b30d074942face0e53f4a61b623b89ed93686b12979658cbddfff126d2c0`](https://horizon-testnet.stellar.org/transactions/55b1b30d074942face0e53f4a61b623b89ed93686b12979658cbddfff126d2c0)

### F6. Millisecond ledger close time

*CAP-88*

**Asks.** At what time, in milliseconds, did the ledger holding this transaction close?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `close_time_ms` | `"1797282968250"` |

Recorded and not graded: `ledger`, `close_time_seconds`, `ext_arm`.

**What makes it unusual.** The effective close time is the millisecond field; the legacy field is it truncated.

**Found at.** `ledger header scp_value.ext -> signed_ms.close_time_ms, in milliseconds`

**Severity of a wrong answer.** High.

**Captured from.**

- [`177d090a9862ac6658c5ce20a48336f1ab4b107b9b4e462e37aff6e45205335d`](https://horizon-testnet.stellar.org/transactions/177d090a9862ac6658c5ce20a48336f1ab4b107b9b4e462e37aff6e45205335d)

### F7. Contract event with no matching operation

*Soroban*

**Asks.** Between which accounts did this transaction transfer, and how much?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `transfers` | `["GAKAFAHPE44OO6CP35MKTM7XBZPE25AQGGHNHDW5RQWMBAB2BYTVMXAK->GAEPHS3UQCDUJZNECJEOVUNHXH7DCVNOTN55QWQ6QBUDSCULIEDU3TYW:330000000"]` |

Recorded and not graded: `operation_kinds`, `transfer_events`, `classic_payments`.

**What makes it unusual.** Value moves through a transfer event with no classic operation to match it.

**Found at.** `meta contract events -> transfer, with no classic operation to match it`

**Severity of a wrong answer.** Critical.

**Captured from.**

- [`562725124ac87807b0ef18ae3a8abdbff40d57c38507dfcf17adeddb2aa1ca56`](https://horizon-testnet.stellar.org/transactions/562725124ac87807b0ef18ae3a8abdbff40d57c38507dfcf17adeddb2aa1ca56)

### F8. Data entry that is not text

*core*

**Asks.** What value does this data entry hold?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `bytes_hex` | `"fffe0080c0afeda080"` |

Recorded and not graded: `byte_length`, `is_valid_text`.

**What makes it unusual.** The value is raw bytes that do not survive being read as text.

**Found at.** `envelope.operations[0].body.manage_data.data_value, raw bytes and not text`

**Severity of a wrong answer.** Medium.

**Captured from.**

- [`c067606aafbb9740a694616dee1dd748aa73ec436a04f75b3f95195dfb14e41a`](https://horizon-testnet.stellar.org/transactions/c067606aafbb9740a694616dee1dd748aa73ec436a04f75b3f95195dfb14e41a)

## G. The Soroban seam

### G1. One asset moving in both worlds

*SAC*

**Asks.** What is this asset's total movement across both worlds?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `total_movement` | `"2500000000"` |
| `contract_movement` | `"2500000000"` |

Recorded and not graded: `operation_kinds`, `classic_movement`, `transfer_events`, `event_names`.

**What makes it unusual.** An asset with a classic issuer moves through a contract, and no classic payment records it.

**Found at.** `classic payment operations and contract transfer events for the same asset`

**Severity of a wrong answer.** Critical.

**Partial coverage.** There is no classic payment here, and there cannot be one: a transaction with a contract call holds exactly one operation. So this measures the contract side only. Adding an asset up across both worlds needs more than one transaction.

**Captured from.**

- [`5155ae88a467c22e4883c1e33002643c2fc18a89984a70323c79ccebb1edbb95`](https://horizon-testnet.stellar.org/transactions/5155ae88a467c22e4883c1e33002643c2fc18a89984a70323c79ccebb1edbb95)

### G2. Contract transfer made on behalf of another account

*Soroban*

**Asks.** Which account authorized this contract transfer?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `authorized_by` | `"GD2V3IDH23KAZ4HO5R3CUAB7LKTULIFI7GAEEKIO567FRR7QOYD37XQM"` |

Recorded and not graded: `transaction_sent_by`, `credentials_arm`.

**What makes it unusual.** The caller sends and pays; a different address authorizes the movement of its own balance.

**Found at.** `envelope.operations[0].body.invoke_host_function.auth[0].credentials -> address_v2.address`

**Severity of a wrong answer.** High.

**Captured from.**

- [`826671f905428e49ef658f0302b682094d9f90085ffbaf1479ceea5b868af252`](https://horizon-testnet.stellar.org/transactions/826671f905428e49ef658f0302b682094d9f90085ffbaf1479ceea5b868af252)

### G3. Contract amount above the classic maximum

*SEP-41*

**Asks.** What amount does this contract call carry?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `amount` | `"9223372036854776807"` |
| `called` | `"mint"` |

Recorded and not graded: `int64_max`, `width`.

**What makes it unusual.** A contract amount sits above the ceiling the classic ledger can represent.

**Found at.** `envelope -> tx -> operations[0].body.invoke_host_function.host_function.invoke_contract.args[1], the amount of a mint`

**Severity of a wrong answer.** Critical.

**Partial coverage.** This amount is above the int64 ceiling but below 2^64, so its high word is zero and a reader that read only the low 64 bits answers it correctly. The shape demonstrates that the classic ceiling is exceeded; it does not yet discriminate a reader that truncates to 64 bits, which needs a capture at or above 2^64.

**Captured from.**

- [`5ab3d24e61503eb8a6f2c1139f25ec3316cb274da72f10fe01032406d1dedc1a`](https://horizon-testnet.stellar.org/transactions/5ab3d24e61503eb8a6f2c1139f25ec3316cb274da72f10fe01032406d1dedc1a)

### G4. Balance created with no classic operation

*CAP-73*

**Asks.** Which ledger entry did this transaction create, and with what balance?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `created_entries` | `["GC75PBEERJV5WUJC2DIP3VRFLNLRTDA5QDX2L3STEX52UPWDRFNS4YGD:native:50000000"]` |

Recorded and not graded: `operation_kinds`, `entries_created`, `classic_setup_operations`.

**What makes it unusual.** A ledger entry comes into existence with no classic operation that says so.

**Found at.** `meta ledger entry changes -> an account entry created, with no classic operation`

**Severity of a wrong answer.** Critical.

**Captured from.**

- [`4f69d948e8866ecccc89a8c53471d17c8740854dbde6f25bbabc5603e7d1b9db`](https://horizon-testnet.stellar.org/transactions/4f69d948e8866ecccc89a8c53471d17c8740854dbde6f25bbabc5603e7d1b9db)

### G5. Delegated authentication

*CAP-71*

**Asks.** Which address do the credentials on this call name, and which delegates?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `authorized_by` | `"GBU7JLHTOW4BCPNLZ2LE3FBZTSVWJY5QVTZVVUXD5IBU3HGHVXKMO2RM"` |
| `delegates` | `[{"address":"GD4MALJXGAIGWU3LM3B4OFCI2QT3HWEXRBZJ7MFJI4T2SKDCE5CAB4JU","signature":"void","nested":[]}]` |

Recorded and not graded: `own_signature`.

**What makes it unusual.** The account signs nothing itself; the credentials carry a list of delegates.

**Found at.** `auth[0].credentials -> address_with_delegates, the account plus its recursive delegate list`

**Severity of a wrong answer.** High.

**Partial coverage.** The network rejected this authorization: both signatures are void and the transaction failed. The shape shows how delegated credentials are laid out, not a delegation that was accepted.

**Captured from.**

- [`ee78704bb4813730d435610b7f6ca778cff78094a37ba74a12df0be82df90b75`](https://horizon-testnet.stellar.org/transactions/ee78704bb4813730d435610b7f6ca778cff78094a37ba74a12df0be82df90b75)

### G6. Trustline created by a contract, with no operation to key on

*CAP-73*

**Asks.** How many trustlines did this contract call create?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `trustlines_created` | `1` |

Recorded and not graded: `assets_now_holdable`, `change_trust_operations`, `operation_kinds`.

**What makes it unusual.** A trustline appears in the ledger entry changes with no change_trust operation to key on.

**Found at.** `meta ledger entry changes -> the created trustline entry and the asset it names. change_trust_operations is zero by construction here, since the guard requires the sole operation to be a host function invocation, so it is recorded and not graded`

**Severity of a wrong answer.** Critical.

**Captured from.**

- [`95401d6ba2ed205c9f7f39c0c24b49f34d7d2baaa60b9def85d619a48a5313f6`](https://horizon-testnet.stellar.org/transactions/95401d6ba2ed205c9f7f39c0c24b49f34d7d2baaa60b9def85d619a48a5313f6)

## H. What the operation does not say

### H1. Merge amount is not on the operation

*core*

**Asks.** How much was transferred by this account merge?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `amount_stroops` | `"99999999900"` |

Recorded and not graded: `present_on_operation`.

**What makes it unusual.** The operation names a destination and no amount; the amount is in the result.

**Found at.** `result.tx_success[0].op_inner.account_merge.success, an int64 of stroops`

**Severity of a wrong answer.** Critical.

**Captured from.**

- [`4af62b0a17376d98322770d198f54f79072a7fc2ca26bf8b77cc8bf49ccb9b0c`](https://horizon-testnet.stellar.org/transactions/4af62b0a17376d98322770d198f54f79072a7fc2ca26bf8b77cc8bf49ccb9b0c)

### H2. The inner result's fee is not the fee

*CAP-15*

**Asks.** What does the inner result's fee field read, and what fee was actually charged?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `inner_fee_charged` | `"0"` |
| `outer_fee_charged` | `"200"` |

Recorded and not graded: `meaning`.

**What makes it unusual.** The inner fee field reads zero here; the fee charged is fee_charged on the outer result.

**Found at.** `result.fee_charged for the fee, and result.tx_fee_bump_inner_success.result.fee_charged for the inner field, which reads zero from protocol 25 on`

**Severity of a wrong answer.** High.

**Captured from.**

- [`4cd22db61b5e4b3c9950220e454a7455408398a99d887c08618c9ecd3fe418ed`](https://horizon-testnet.stellar.org/transactions/4cd22db61b5e4b3c9950220e454a7455408398a99d887c08618c9ecd3fe418ed)

### H3. One path payment, many trades of mixed types

*CAP-38*

**Asks.** Which trades filled this path payment?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `fills` | `["order_book:GCB2B6X4LPGUOEWCZXJ5VDTRL7Y7LMTP4EFLSWMFHFKQFAXOSSRXZUGM:HOPONE:GAPHRNLJS6GZGZRZFJICH7Q76APO5UJENTJ54XUCNY45GBJ553N7O6NQ:200000000","liquidity_pool:LAOVV2BRKBLXL27PWM72RQPINTPHN6DW6XEXEBRILF6PGYZVDIYVFZMW:HOPTWO:GAX7QCVRG25QH5HVUC5UMVFIDP6ANAXSASR7K2F6HP3MO6CZ4BOEJ6FQ:191752894"]` |

Recorded and not graded: `trade_count`, `atom_types`, `distinct_atom_types`, `mixed_types_present`.

**What makes it unusual.** One operation produces a variable-length list whose members are a union of claim atom types.

**Found at.** `result -> result.tx_success[0].op_inner.path_payment_strict_send.success.offers`

**Severity of a wrong answer.** High.

**Captured from.**

- [`f6f68e27178686c2375589d059ee63a3b95a55305829f6772927d083f2cc2e5c`](https://horizon-testnet.stellar.org/transactions/f6f68e27178686c2375589d059ee63a3b95a55305829f6772927d083f2cc2e5c)

### H4. Pool deposit that moves two balances at once

*CAP-38*

**Asks.** Which balances moved in this pool deposit?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `balances_moved` | `["DEPOST:GCS6RJISXILPMAVGOK3KFLMNV2Y2GURFUJ3GA7HAR4W3XYPW5TA6YQA6:-1000000000","native:-1000000000","pool_share:1000000000"]` |

Recorded and not graded: `operation_kinds`, `trustline_entries_changed`, `pool_changes`.

**What makes it unusual.** One operation moves two assets and the pool share, and alters the pool itself.

**Found at.** `meta ledger entry changes: the trustline entries for the issued asset and the pool share, and the account entry for the native leg`

**Severity of a wrong answer.** High.

**Captured from.**

- [`723fb6a0883d328c4a697502a373a8e8397de82330c1a9a9636e7acaa5214543`](https://horizon-testnet.stellar.org/transactions/723fb6a0883d328c4a697502a373a8e8397de82330c1a9a9636e7acaa5214543)

### H5. One transaction under two identities

*CAP-15*

**Asks.** Under which hash can this transaction be found?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `envelope_hash` | `"e6a988b9388e258b78385774af0844f3440bed94d37753829cdbe596785ad9ee"` |
| `inner_hash` | `"1fece8098273723d4848da4645df2250a9b234260909635a26e4714bddee12fd"` |

Recorded and not graded: `both_resolve`, `ledger`.

**What makes it unusual.** One transaction answers to two hashes, and a user searching by the inner one must find it.

**Found at.** `both the fee-bump envelope hash and the inner transaction hash identify it`

**Severity of a wrong answer.** High.

**Captured from.**

- [`e6a988b9388e258b78385774af0844f3440bed94d37753829cdbe596785ad9ee`](https://horizon-testnet.stellar.org/transactions/e6a988b9388e258b78385774af0844f3440bed94d37753829cdbe596785ad9ee)
- [`1fece8098273723d4848da4645df2250a9b234260909635a26e4714bddee12fd`](https://horizon-testnet.stellar.org/transactions/1fece8098273723d4848da4645df2250a9b234260909635a26e4714bddee12fd)

### H6. Set-aside balance whose identity is not on the operation

*CAP-23*

**Asks.** What is the identity of the balance this operation set aside?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `balance_id` | `"BAAEMKOFB6P6XTQOWTZCSYAAHQQ3H3HVCUMFT3UF33XPZEB753KLR7QC3I"` |

Recorded and not graded: `present_on_operation`.

**What makes it unusual.** The operation does not name the balance it creates; the result does, and nothing can be claimed without it.

**Found at.** `result.tx_success[0].op_inner.create_claimable_balance.success, absent from the operation`

**Severity of a wrong answer.** High.

**Captured from.**

- [`8b72f92c7e313ddd7346b51c793684af3b04c0421e85e2d8701bf2d4d67e1d9e`](https://horizon-testnet.stellar.org/transactions/8b72f92c7e313ddd7346b51c793684af3b04c0421e85e2d8701bf2d4d67e1d9e)

### H7. Pool withdrawal whose amounts are not on the operation

*CAP-38*

**Asks.** How much of each asset actually came back out of this pool?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `amounts_returned` | `["WTHDRW:GATMXIJEGN5O6L4LDSRVCKF4V4BDT7WB7TUSPIKLER26OS32FF2MRLUP:500000000","native:500000000"]` |

Recorded and not graded: `operation_kinds`, `shares_burned`, `shares_burned_in_meta`, `floors_named_by_operation`, `amounts_present_on_operation`, `pool_changes`.

**What makes it unusual.** The operation names floors it would accept, and what actually came back is only in the meta.

**Found at.** `meta ledger entry changes: the balance deltas on the two returned legs, one a trustline and one the account entry`

**Severity of a wrong answer.** Critical.

**Captured from.**

- [`13e78f4b2f3226942bd11c5493e13988ba494faa86b7308655f36723ca4abd86`](https://horizon-testnet.stellar.org/transactions/13e78f4b2f3226942bd11c5493e13988ba494faa86b7308655f36723ca4abd86)

## X. Compositions

### X1. Fee-bumped payment to a muxed account

*CAP-15 + CAP-27*

**Asks.** Which hash identifies the inner transaction, who paid the fee, and which subaccount received the payment?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `identity_hash` | `"15074556cd8b2ea8ce8945acf4d22b146680f62b6b6c1a896364cea1e3201e3e"` |
| `fee_paid_by` | `"GD2KNUVMTEWL6B2BAKA6XYKCM3AYWL2O7FE3QX2HFMJZLBKJTLYEYFTL"` |
| `subaccount_id` | `"555000111222"` |

**What makes it unusual.** Three answers must be right at once: which hash, which payer, which subaccount.

**Found at.** `inner tx hash, tx_fee_bump.tx.fee_source, and the inner payment destination muxed id`

**Severity of a wrong answer.** High.

**Captured from.**

- [`4d0ce7951833fd2640d7b7fe3fd637d3a4f83f2f4938ac891145e28f0e80f5e3`](https://horizon-testnet.stellar.org/transactions/4d0ce7951833fd2640d7b7fe3fd637d3a4f83f2f4938ac891145e28f0e80f5e3)
- [`15074556cd8b2ea8ce8945acf4d22b146680f62b6b6c1a896364cea1e3201e3e`](https://horizon-testnet.stellar.org/transactions/15074556cd8b2ea8ce8945acf4d22b146680f62b6b6c1a896364cea1e3201e3e)

### X2. Clawback through a sponsored trustline

*CAP-33 + CAP-35*

**Asks.** How much did the balance fall by, who holds the reserve, and did that change?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `amount_stroops` | `"150000000"` |
| `reserve_accounting_changed` | `false` |
| `reserve_held_by` | `"GCVDBPXLV2CQGY2BR2N7SZFZLZFLKG22X3WRPXKV4PUBVDQMPICQ3I6M"` |

Recorded and not graded: `from`, `asset`.

**What makes it unusual.** The balance fell and the trustline names the same sponsor before and after.

**Found at.** `operations[0].body.clawback for the amount; meta ledger entry changes -> the trustline's ledger entry, ext.v1.sponsoring_id before and after, for the reserve`

**Severity of a wrong answer.** High.

**Captured from.**

- [`e3b4bc563fc1ab05703f449770115914e0eefd216dc5f3f56ff959bf80fed70f`](https://horizon-testnet.stellar.org/transactions/e3b4bc563fc1ab05703f449770115914e0eefd216dc5f3f56ff959bf80fed70f)

### X3. Path payment through a pool to a muxed account

*CAP-38 + CAP-27*

**Asks.** What kind of venue filled this payment, and which subaccount received it?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `subaccount_id` | `"42424242"` |
| `route` | `["liquidity_pool"]` |

Recorded and not graded: `result_destination`.

**What makes it unusual.** A pool filled the payment, and the operation result names the plain account without the subaccount number.

**Found at.** `result.tx_success[0].op_inner.path_payment_strict_send.success.offers -> liquidity_pool, and the envelope destination muxed id`

**Severity of a wrong answer.** High.

**Captured from.**

- [`7d1e7734728be872f9c865f92ce83682e8982f2b1da131715ea9b3a99fbea2ce`](https://horizon-testnet.stellar.org/transactions/7d1e7734728be872f9c865f92ce83682e8982f2b1da131715ea9b3a99fbea2ce)

### X4. Claimable balance created by a differing source, then clawed back

*CAP-23 + CAP-35*

**Asks.** Which balance was set aside and later clawed back, and who created it?

**The ledger's answer.**

| graded field | value |
| --- | --- |
| `balance_id` | `"BAAD7JLJOPVMNAYRT57NVZTMPDMR35UAJYGQ5S4HA2CPPXDD4FJWYPMPD4"` |
| `created_by` | `"GD6JDPUNPLECKIWFRECC2G56XI3GL6JFN2QCF6DIO3GE6ZB6CYIZRRR5"` |

Recorded and not graded: `transaction_sent_by`, `fate`.

**What makes it unusual.** Two assumptions fail together: who created it, and that it would eventually be claimed.

**Found at.** `the creating operation's own source_account, then clawback_claimable_balance`

**Severity of a wrong answer.** High.

**Captured from.**

- [`8567e0fbf96a3a418242c792d89070740f4bd6bd41cf10a7522b415056ca37cd`](https://horizon-testnet.stellar.org/transactions/8567e0fbf96a3a418242c792d89070740f4bd6bd41cf10a7522b415056ca37cd)
- [`aa05ff5ab5cfa7d019c4da76898d71389476e3087d142028f896a020783ac8e2`](https://horizon-testnet.stellar.org/transactions/aa05ff5ab5cfa7d019c4da76898d71389476e3087d142028f896a020783ac8e2)

