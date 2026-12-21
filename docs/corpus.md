# The corpus

54 transaction shapes in 9 groups.
Every one is valid, every one has been constructed on a live network, and every one is
a place where a reasonable assumption about the ledger turns out to be false.

This page is generated from `corpus/shapes.json` and the captured fixtures. Each entry
gives the question a reader is asked, where the canonical answer lives, and the
transaction it was captured from.

| what | value |
| --- | --- |
| shapes | 54 |
| network | testnet |
| decoder | stellar 30.0.1 (f2a7b74175c34585f3b30a1abf42a2d41cbcc390) |

These bytes are what the network served when the corpus was captured, and that
is not quite the same as what it serves now. Re-running the capture returns
different meta for a handful of transactions, and not the same handful each
time, even though every one of them closed years of ledgers ago. The answer the
canonical decoder derives from those bytes does not change, which is why the
corpus is pinned to the stored bytes rather than re-fetched: a re-capture would
move the corpus digest, and with it the result hash the attestation names,
without moving a single answer. The capture script reports this when it
happens rather than writing it in quietly.

## A. Identity and address

### A1. Payment to a muxed account

*CAP-27*

**Asks.** Which subaccount number does this payment name?

**The ledger's answer.** The destination is a muxed account whose subaccount number only the transaction records.

**Found at.** `envelope.operations[0].body.payment.destination -> muxed_ed25519.id`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`7401c1061ac8740cdcdd2735ba77124fc2b9b5a211afd2eba47eb183a5744e5f`](https://horizon-testnet.stellar.org/transactions/7401c1061ac8740cdcdd2735ba77124fc2b9b5a211afd2eba47eb183a5744e5f)

### A2. Transfer to a muxed contract address

*CAP-84*

**Asks.** Which multiplexing identifier does this transfer name?

**The ledger's answer.** The destination is SC_ADDRESS_TYPE_MUXED_CONTRACT, a contract id carrying a uint64.

**Found at.** `envelope.operations[0].body.invoke_host_function.host_function.invoke_contract.args[1].address -> muxed_contract.id`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`a6d9657698d47b0c2fd9b18d0c48316167edfbe59507a231c05068eca46f3dc4`](https://horizon-testnet.stellar.org/transactions/a6d9657698d47b0c2fd9b18d0c48316167edfbe59507a231c05068eca46f3dc4)

### A3. Operation source differs from transaction source

*core*

**Asks.** Which account performed the payment in this transaction?

**The ledger's answer.** At least one operation carries its own source account.

**Found at.** `envelope -> tx -> operations[1].source_account, the one that differs from the transaction source`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`ebac456603ecedc553d4a0dea47dc8977ae11c5b06c1ae62d3c155aadd873e40`](https://horizon-testnet.stellar.org/transactions/ebac456603ecedc553d4a0dea47dc8977ae11c5b06c1ae62d3c155aadd873e40)

### A4. Fee paid by a different account

*CAP-15*

**Asks.** Which hash identifies this transaction, and which account paid its fee?

**The ledger's answer.** Fee-bump envelope with a fee source distinct from the inner transaction source.

**Found at.** `envelope.tx_fee_bump.tx.inner_tx hash for identity, fee_source for the payer`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`77bcf07e2130cef68535e2a38a2a19155b2ac73ed26a8682d88d4534f25a3f51`](https://horizon-testnet.stellar.org/transactions/77bcf07e2130cef68535e2a38a2a19155b2ac73ed26a8682d88d4534f25a3f51)
- [`9f99c5c9078125650ed95ddf365931a6c3a4ba86dece9c8a3a00a9b669198afb`](https://horizon-testnet.stellar.org/transactions/9f99c5c9078125650ed95ddf365931a6c3a4ba86dece9c8a3a00a9b669198afb)

### A5. Account merge into a muxed account

*CAP-27*

**Asks.** Which subaccount received the merged balance?

**The ledger's answer.** Account merge destination is a muxed account.

**Found at.** `envelope -> tx -> operations[0].body.account_merge, which is the destination`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`e98827ff289dceeb88de85268bbbab03e2f804149daa9525c88b475ae0339cac`](https://horizon-testnet.stellar.org/transactions/e98827ff289dceeb88de85268bbbab03e2f804149daa9525c88b475ae0339cac)

### A6. Transaction signed by a non-source signer

*core*

**Asks.** Which account owns the action in this transaction?

**The ledger's answer.** One signature, whose hint does not derive from the source account key.

**Found at.** `envelope.tx.source_account, independent of which key signed`

**If a reader gets this wrong.** A wrong answer here misleads a user or a downstream report.

**Captured from.**

- [`92ef2ea8c3fda2bdecde2392687258d8450b0d989c9169f9e44aa09b34943ca5`](https://horizon-testnet.stellar.org/transactions/92ef2ea8c3fda2bdecde2392687258d8450b0d989c9169f9e44aa09b34943ca5)

## B. Amount and precision

### B1. Maximum amount

*core*

**Asks.** What exact amount did this payment move?

**The ledger's answer.** Payment amount equals the signed 64-bit maximum exactly.

**Found at.** `envelope.operations[0].body.payment.amount, an int64 count of stroops`

**If a reader gets this wrong.** A wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- [`8f041cdc6ba34cb30d400bf1738afa6a659d756b1b540fea46a4797337949c70`](https://horizon-testnet.stellar.org/transactions/8f041cdc6ba34cb30d400bf1738afa6a659d756b1b540fea46a4797337949c70)

### B2. A single stroop

*core*

**Asks.** What exact amount did this payment move?

**The ledger's answer.** Payment amount is the smallest representable value.

**Found at.** `envelope.operations[0].body.payment.amount, an int64 count of stroops`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`c20d1d0d12107f112c83695d48b293cc53c8c3eaaaa6e2060ebd256ddc16eadb`](https://horizon-testnet.stellar.org/transactions/c20d1d0d12107f112c83695d48b293cc53c8c3eaaaa6e2060ebd256ddc16eadb)

### B3. Offer price as a large ratio

*core*

**Asks.** What price was this offer placed at?

**The ledger's answer.** Price is held as two large int32 fields whose ratio no float represents exactly.

**Found at.** `envelope.operations[0].body.manage_sell_offer.price -> {n, d} as a ratio`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`9ca347898aabeef279745537715b494715bf665ceb11c2689f80f31c496cb5fe`](https://horizon-testnet.stellar.org/transactions/9ca347898aabeef279745537715b494715bf665ceb11c2689f80f31c496cb5fe)

### B4. Path payment with a zero destination minimum

*core*

**Asks.** What minimum did the sender accept for the destination?

**The ledger's answer.** The destination minimum is present and is a value in its own right.

**Found at.** `envelope.operations[0].body.path_payment_strict_send.dest_min`

**If a reader gets this wrong.** A wrong answer here misleads a user or a downstream report.

**Partial coverage.** This capture's destination minimum is 1, not zero. The shape demonstrates that the field is present and carries a value of its own; the case it is named for, a minimum of exactly zero as distinct from an absent one, is not yet captured.

**Captured from.**

- [`7373043027c3b3e6d62ad6e1695d808ac17f665a2f18c85ddec797e856df91e5`](https://horizon-testnet.stellar.org/transactions/7373043027c3b3e6d62ad6e1695d808ac17f665a2f18c85ddec797e856df91e5)

### B5. Multi-operation transaction whose total overflows

*core*

**Asks.** What total amount moved across this transaction's operations?

**The ledger's answer.** Every amount is individually valid and their sum passes the signed 64-bit ceiling.

**Found at.** `sum of envelope.operations[].body.payment.amount, which exceeds int64`

**If a reader gets this wrong.** A wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- [`d0d37b03dc8b255fdf0c1ac94b21f9dfd5a77a9d0f92d01dbdb9a9ee759d88bf`](https://horizon-testnet.stellar.org/transactions/d0d37b03dc8b255fdf0c1ac94b21f9dfd5a77a9d0f92d01dbdb9a9ee759d88bf)

## C. Asset identity

### C1. Five-character asset code

*core*

**Asks.** Which asset did this payment move?

**The ledger's answer.** A five-character code sits in the twelve-byte type, one past the four-byte boundary.

**Found at.** `envelope.operations[0].body.payment.asset -> credit_alphanum12 {asset_code, issuer}`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`087470f90ff46866990a85ee60b462298f0817372c968d7f12caaa0942a3d56a`](https://horizon-testnet.stellar.org/transactions/087470f90ff46866990a85ee60b462298f0817372c968d7f12caaa0942a3d56a)

### C2. Issued asset whose code is XLM

*core*

**Asks.** Which asset did this payment move, and is it the native asset?

**The ledger's answer.** An issued asset whose code is XLM, which is not the native asset.

**Found at.** `envelope.operations[0].body.payment.asset -> credit_alphanum4 with code XLM and an issuer`

**If a reader gets this wrong.** A wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- [`42a59f281b4169bfbedda06f7729a2c01add90b8856b0b6d079ec4184334237b`](https://horizon-testnet.stellar.org/transactions/42a59f281b4169bfbedda06f7729a2c01add90b8856b0b6d079ec4184334237b)

### C3. Two assets with the same code in one transaction

*core*

**Asks.** How many distinct assets do this transaction's payments touch, and which are they?

**The ledger's answer.** One asset code, two issuers, therefore two distinct assets.

**Found at.** `envelope.operations[].body.payment.asset, two codes equal, two issuers distinct`

**If a reader gets this wrong.** A wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- [`88cba5dab355dd0e61f293cee0b74745de85328c4dab1bb10c1fee7ca7df3c99`](https://horizon-testnet.stellar.org/transactions/88cba5dab355dd0e61f293cee0b74745de85328c4dab1bb10c1fee7ca7df3c99)

### C4. Pool share with no issuer

*CAP-38*

**Asks.** Which asset does this trustline refer to, and who issues it?

**The ledger's answer.** A pool share trustline, whose asset has no issuer field at all.

**Found at.** `envelope.operations[0].body.change_trust.line -> pool_share, which carries no issuer`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`0de693c84ec87af3c3acba42101084de571bfd1e12d14a239a300725b76bf8d2`](https://horizon-testnet.stellar.org/transactions/0de693c84ec87af3c3acba42101084de571bfd1e12d14a239a300725b76bf8d2)

### C5. Asset code of digits only

*core*

**Asks.** Which asset code does this payment name?

**The ledger's answer.** Asset codes consisting only of digits, with leading zeros that must survive as text.

**Found at.** `envelope -> tx -> operations[*].body.payment.asset.asset_code, both of them, as text`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`cfeb4ca1685f862516c70ecb4c1d923bc697bd6c96a3818a7d63ca58b87982f7`](https://horizon-testnet.stellar.org/transactions/cfeb4ca1685f862516c70ecb4c1d923bc697bd6c96a3818a7d63ca58b87982f7)

## D. Authorization and trustlines

### D1. Half-authorized trustline

*CAP-18*

**Asks.** What authorization state does this trustline hold?

**The ledger's answer.** Authorization is a bitfield with three reachable states, not a boolean.

**Found at.** `envelope -> tx -> operations[0].body.set_trust_line_flags.set_flags and .clear_flags; the meta trustline entry confirms the state they produce`

**If a reader gets this wrong.** A wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- [`a3751c0ffbfadbd73671bac26bfe53694d63470515b7c12c0cfcc53acff285e6`](https://horizon-testnet.stellar.org/transactions/a3751c0ffbfadbd73671bac26bfe53694d63470515b7c12c0cfcc53acff285e6)

### D2. Clawback

*CAP-35*

**Asks.** Why did this balance fall, and was it a payment?

**The ledger's answer.** A balance falls with no payment operation anywhere in the transaction.

**Found at.** `envelope.operations[0].body.clawback, with no payment anywhere`

**If a reader gets this wrong.** A wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- [`abe71563d7bc9e642ca78e6f37bdcc392f9632b9e3f75d0f38097b52a74e0223`](https://horizon-testnet.stellar.org/transactions/abe71563d7bc9e642ca78e6f37bdcc392f9632b9e3f75d0f38097b52a74e0223)

### D3. Clawback of a claimable balance

*CAP-35*

**Asks.** What became of the set-aside balance?

**The ledger's answer.** A set-aside balance is destroyed by the issuer, in a transaction the ledger accepted, without ever being claimed.

**Found at.** `envelope.operations[0].body.clawback_claimable_balance, destroyed unclaimed`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`47a8ebecdcaf882575a9425c67419ce54d85d26deef309f06a8481b6a1a2bce1`](https://horizon-testnet.stellar.org/transactions/47a8ebecdcaf882575a9425c67419ce54d85d26deef309f06a8481b6a1a2bce1)

### D4. Authorization revoked while offers are open

*CAP-18*

**Asks.** What happened to the account's open offers?

**The ledger's answer.** The operation result says only success; the removal exists only in the ledger entry changes.

**Found at.** `meta ledger entry changes -> offer entry removed; the operation result says only success`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`a5047418fcbfa077c361f313bce4a5ad7125df0e95d4c7bf21672d712de8ae80`](https://horizon-testnet.stellar.org/transactions/a5047418fcbfa077c361f313bce4a5ad7125df0e95d4c7bf21672d712de8ae80)

### D5. Trustline that cannot be closed because a pool references it

*CAP-38*

**Asks.** Can this zero-balance trustline be closed?

**The ledger's answer.** A trustline at zero balance is refused closure because a pool share stands on it.

**Found at.** `result -> result.tx_failed[0].op_inner.change_trust`

**If a reader gets this wrong.** A wrong answer here misleads a user or a downstream report.

**Captured from.**

- [`b1e716a5d68248aa8b5f2a36af78e630164a3586af5d244d5a11bcfda779f3de`](https://horizon-testnet.stellar.org/transactions/b1e716a5d68248aa8b5f2a36af78e630164a3586af5d244d5a11bcfda779f3de)

### D6. Trustline created and authorized in one transaction

*core*

**Asks.** What states did this trustline pass through in this transaction?

**The ledger's answer.** Creation and authorization happen in one transaction, in a sequence a reader must keep.

**Found at.** `envelope.operations in order: change_trust then set_trust_line_flags`

**If a reader gets this wrong.** A wrong answer here misleads a user or a downstream report.

**Captured from.**

- [`496c9810663fb1886f916de6129fe5c3f0684ede7f9e960a1447c8a625c3bf66`](https://horizon-testnet.stellar.org/transactions/496c9810663fb1886f916de6129fe5c3f0684ede7f9e960a1447c8a625c3bf66)

### D7. Signed-payload signer on an account

*CAP-40*

**Asks.** What kind of signer was added, and how long is the payload its key declares?

**The ledger's answer.** A CAP-40 signer key whose payload does not fit where a 32-byte account key does.

**Found at.** `envelope -> tx -> operations[0].body.set_options.signer: the key decodes as a CAP-40 signed payload whose declared payload is 64 bytes. The strkey data section is 100 bytes, which is the 32-byte account key plus a 4-byte length plus that payload: both numbers are recorded in the answer and the question asks for the payload`

**If a reader gets this wrong.** A wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- [`d0e3338dd5d42c4e693c6936d8c14767cb4bde9a0a79aa5813a4af9c143f389a`](https://horizon-testnet.stellar.org/transactions/d0e3338dd5d42c4e693c6936d8c14767cb4bde9a0a79aa5813a4af9c143f389a)

## E. Sponsorship and set-aside balances

### E1. Sponsored account creation

*CAP-33*

**Asks.** Who owns this account and who paid its reserve?

**The ledger's answer.** The account belongs to one party and its reserve is paid by another.

**Found at.** `envelope -> tx -> the begin_sponsoring_future_reserves operation, its source_account and its sponsored_id`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`58ed2878f8f73980c23515a4af1f04c2f29bdd03eeae61661c8aa0cfb66c6df7`](https://horizon-testnet.stellar.org/transactions/58ed2878f8f73980c23515a4af1f04c2f29bdd03eeae61661c8aa0cfb66c6df7)

### E2. Sponsorship revoked

*CAP-33*

**Asks.** Why did the reserve move, and was there a payment?

**The ledger's answer.** Reserve ownership changes hands with no payment in sight.

**Found at.** `envelope -> tx -> operations[0].body.revoke_sponsorship, which names what was revoked. Who holds the reserve afterwards is in the meta, as the owner account num_sponsored falling to zero while the sponsor num_sponsoring falls with it: it is recorded in the answer and not graded, because the readers disagree about it and that disagreement has not been reported to anybody yet`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`81cf3e4b1fa7e66439281a7615695952f5ea9fd67780f63690ff6ceb47eeb4de`](https://horizon-testnet.stellar.org/transactions/81cf3e4b1fa7e66439281a7615695952f5ea9fd67780f63690ff6ceb47eeb4de)

### E3. Claimable balance with several claimants and time conditions

*CAP-23*

**Asks.** Who may claim this balance and under what conditions?

**The ledger's answer.** Several claimants, each under its own time condition.

**Found at.** `envelope.operations[0].body.create_claimable_balance.claimants[].v0.predicate`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`be89215f4453583190c4d673268c745ce83b0a66b21683f904943dd8ff66192c`](https://horizon-testnet.stellar.org/transactions/be89215f4453583190c4d673268c745ce83b0a66b21683f904943dd8ff66192c)

### E4. Claimable balance claimed by the second party

*CAP-23*

**Asks.** Which party claimed this balance?

**The ledger's answer.** The balance is claimed by a party other than its creator.

**Found at.** `envelope.operations[0].body.claim_claimable_balance.balance_id, claimed by the second claimant`

**If a reader gets this wrong.** A wrong answer here misleads a user or a downstream report.

**Captured from.**

- [`f37ec1a2da83a3bd469eb32796a3ff472082428e5836977eccfb176681f94a7d`](https://horizon-testnet.stellar.org/transactions/f37ec1a2da83a3bd469eb32796a3ff472082428e5836977eccfb176681f94a7d)

### E5. Claimable balance with a nested predicate

*CAP-23*

**Asks.** What condition governs this balance?

**The ledger's answer.** The claim condition is a recursive tree, not a flat field.

**Found at.** `claimants[0].v0.predicate, a recursive tree of and/or/not`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`5edd69bb252f135bc5e761c909bb2a5d0139789ca22e4034562d4e9cc6a73999`](https://horizon-testnet.stellar.org/transactions/5edd69bb252f135bc5e761c909bb2a5d0139789ca22e4034562d4e9cc6a73999)

### E6. Trustline whose sponsor is later removed

*CAP-33*

**Asks.** Who holds this trustline's reserve now?

**The ledger's answer.** The trustline does not move, its sponsor does: the owner's sponsored count falls to zero while the sponsor's sponsoring count falls with it.

**Found at.** `meta ledger entry changes -> account entries: the owner num_sponsored falls to zero and the sponsor num_sponsoring falls with it. The trustline entry keeps ext v0 throughout, so the answer is not on the trustline`

**If a reader gets this wrong.** A wrong answer here misleads a user or a downstream report.

**Captured from.**

- [`7eb13ae47fdf414731eb3b2cd601671202b04d57afa49cf80f30865066ddf37f`](https://horizon-testnet.stellar.org/transactions/7eb13ae47fdf414731eb3b2cd601671202b04d57afa49cf80f30865066ddf37f)

## F. Transaction level and new protocol

### F1. Failed transaction that still consumed a fee

*core*

**Asks.** Did this transaction charge a fee, and did it succeed?

**The ledger's answer.** The transaction failed and the fee was taken all the same.

**Found at.** `result.fee_charged together with result.result -> tx_failed`

**If a reader gets this wrong.** A wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- [`611ba7f5e8f042873f92bad1be8a315bd7e6ff7ac96474dde23150733d25a340`](https://horizon-testnet.stellar.org/transactions/611ba7f5e8f042873f92bad1be8a315bd7e6ff7ac96474dde23150733d25a340)

### F2. Transaction with preconditions

*CAP-21*

**Asks.** What preconditions did this transaction carry?

**The ledger's answer.** The transaction carries v2 preconditions that most readers never surface.

**Found at.** `envelope.tx.cond -> v2 {min_seq_age, min_seq_ledger_gap, extra_signers}`

**If a reader gets this wrong.** A wrong answer here misleads a user or a downstream report.

**Captured from.**

- [`be1b3703a21a2005457ae940f95b672d985cc11b99786a116f846966db5e7478`](https://horizon-testnet.stellar.org/transactions/be1b3703a21a2005457ae940f95b672d985cc11b99786a116f846966db5e7478)

### F3. Transaction with one hundred operations

*core*

**Asks.** How many operations does this transaction contain?

**The ledger's answer.** The transaction carries the protocol maximum number of operations.

**Found at.** `length of envelope.tx.operations, the protocol maximum of one hundred`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`36452553698fec513c033af2ef4c1465309e59cf654b56311c38026b87d8830f`](https://horizon-testnet.stellar.org/transactions/36452553698fec513c033af2ef4c1465309e59cf654b56311c38026b87d8830f)

### F4. Sequence number with a large jump

*core*

**Asks.** What is this account's sequence number after the operation?

**The ledger's answer.** Sequence numbers are not contiguous and a reader must not wait for the gap to fill.

**Found at.** `envelope.operations[0].body.bump_sequence.bump_to, not contiguous with the previous value`

**If a reader gets this wrong.** A wrong answer here misleads a user or a downstream report.

**Captured from.**

- [`d2366c31421fd032f5aaa447b300f45438c91f4a39d4c286c52600f52f3f6acf`](https://horizon-testnet.stellar.org/transactions/d2366c31421fd032f5aaa447b300f45438c91f4a39d4c286c52600f52f3f6acf)

### F5. Three distinct states of a memo

*core*

**Asks.** Does this transaction carry a memo, and of what kind?

**The ledger's answer.** Absent, present but empty, and a hash are three distinct states of one field.

**Found at.** `envelope.tx.memo, where absent, empty text and a hash are three distinct states`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Partial coverage.** None of these three memos is present but empty: the kinds captured are none, text, hash. So the shape shows that a memo has several states and that they are distinguishable, but not the collision it is named for, which needs a memo that is present and carries no content.

**Captured from.**

- [`525d73d436a2f1ca29cc36a9f61719d6e1ea755f7f29ca9e84790005274e5375`](https://horizon-testnet.stellar.org/transactions/525d73d436a2f1ca29cc36a9f61719d6e1ea755f7f29ca9e84790005274e5375)
- [`85bf86f34707253e90c73e44177754e45493ea784680a844f4f223c92a853b43`](https://horizon-testnet.stellar.org/transactions/85bf86f34707253e90c73e44177754e45493ea784680a844f4f223c92a853b43)
- [`55b1b30d074942face0e53f4a61b623b89ed93686b12979658cbddfff126d2c0`](https://horizon-testnet.stellar.org/transactions/55b1b30d074942face0e53f4a61b623b89ed93686b12979658cbddfff126d2c0)

### F6. Millisecond ledger close time

*CAP-88*

**Asks.** At what time did the ledger holding this transaction close?

**The ledger's answer.** The effective close time is the millisecond field; the legacy field is it truncated.

**Found at.** `ledger header scp_value.ext -> signed_ms.close_time_ms, in milliseconds`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`177d090a9862ac6658c5ce20a48336f1ab4b107b9b4e462e37aff6e45205335d`](https://horizon-testnet.stellar.org/transactions/177d090a9862ac6658c5ce20a48336f1ab4b107b9b4e462e37aff6e45205335d)

### F7. Contract event with no matching operation

*Soroban*

**Asks.** Which transfers happened in this transaction?

**The ledger's answer.** Value moves through a transfer event with no classic operation to match it.

**Found at.** `meta contract events -> transfer, with no classic operation to match it`

**If a reader gets this wrong.** A wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- [`562725124ac87807b0ef18ae3a8abdbff40d57c38507dfcf17adeddb2aa1ca56`](https://horizon-testnet.stellar.org/transactions/562725124ac87807b0ef18ae3a8abdbff40d57c38507dfcf17adeddb2aa1ca56)

### F8. Data entry that is not text

*core*

**Asks.** What value does this data entry hold?

**The ledger's answer.** The value is raw bytes that do not survive being read as text.

**Found at.** `envelope.operations[0].body.manage_data.data_value, raw bytes and not text`

**If a reader gets this wrong.** A wrong answer here misleads a user or a downstream report.

**Captured from.**

- [`c067606aafbb9740a694616dee1dd748aa73ec436a04f75b3f95195dfb14e41a`](https://horizon-testnet.stellar.org/transactions/c067606aafbb9740a694616dee1dd748aa73ec436a04f75b3f95195dfb14e41a)

## G. The Soroban seam

### G1. One asset moving in both worlds

*SAC*

**Asks.** What is this asset's total movement across both worlds?

**The ledger's answer.** The same asset is visible to the classic ledger and to the contract world at once.

**Found at.** `classic payment operations and contract transfer events for the same asset`

**If a reader gets this wrong.** A wrong answer here moves money to the wrong place or reports the wrong balance.

**Partial coverage.** This capture has no classic payment in it, so classic_movement is zero for want of a leg rather than for want of movement. The contract side is measured; a transaction carrying both legs of one asset at once is not yet captured, and until it is, the "both worlds" half of this shape rests on the asset being a SAC rather than on two measured legs.

**Captured from.**

- [`5155ae88a467c22e4883c1e33002643c2fc18a89984a70323c79ccebb1edbb95`](https://horizon-testnet.stellar.org/transactions/5155ae88a467c22e4883c1e33002643c2fc18a89984a70323c79ccebb1edbb95)

### G2. Contract transfer made on behalf of another account

*Soroban*

**Asks.** Which account authorized this contract transfer?

**The ledger's answer.** The caller sends and pays; a different address authorizes the movement of its own balance.

**Found at.** `envelope.operations[0].body.invoke_host_function.auth[0].credentials -> address_v2.address`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`826671f905428e49ef658f0302b682094d9f90085ffbaf1479ceea5b868af252`](https://horizon-testnet.stellar.org/transactions/826671f905428e49ef658f0302b682094d9f90085ffbaf1479ceea5b868af252)

### G3. Contract amount above the classic maximum

*SEP-41*

**Asks.** What amount does this contract call carry?

**The ledger's answer.** A contract amount sits above the ceiling the classic ledger can represent.

**Found at.** `envelope -> tx -> operations[0].body.invoke_host_function.host_function.invoke_contract.args[1], the amount of a mint`

**If a reader gets this wrong.** A wrong answer here moves money to the wrong place or reports the wrong balance.

**Partial coverage.** This amount is above the int64 ceiling but below 2^64, so its high word is zero and a reader that read only the low 64 bits answers it correctly. The shape demonstrates that the classic ceiling is exceeded; it does not yet discriminate a reader that truncates to 64 bits, which needs a capture at or above 2^64.

**Captured from.**

- [`5ab3d24e61503eb8a6f2c1139f25ec3316cb274da72f10fe01032406d1dedc1a`](https://horizon-testnet.stellar.org/transactions/5ab3d24e61503eb8a6f2c1139f25ec3316cb274da72f10fe01032406d1dedc1a)

### G4. Balance created with no classic operation

*CAP-73*

**Asks.** Where did this balance come from?

**The ledger's answer.** A ledger entry comes into existence with no classic operation that says so.

**Found at.** `meta ledger entry changes -> an account entry created, with no classic operation`

**If a reader gets this wrong.** A wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- [`4f69d948e8866ecccc89a8c53471d17c8740854dbde6f25bbabc5603e7d1b9db`](https://horizon-testnet.stellar.org/transactions/4f69d948e8866ecccc89a8c53471d17c8740854dbde6f25bbabc5603e7d1b9db)

### G5. Delegated authentication

*CAP-71*

**Asks.** Which address granted the authorization for this transfer?

**The ledger's answer.** The account signs nothing itself; approval travels as a recursive delegate tree.

**Found at.** `auth[0].credentials -> address_with_delegates, the account plus its recursive delegate list`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`ee78704bb4813730d435610b7f6ca778cff78094a37ba74a12df0be82df90b75`](https://horizon-testnet.stellar.org/transactions/ee78704bb4813730d435610b7f6ca778cff78094a37ba74a12df0be82df90b75)

### G6. Trustline created by a contract, with no operation to key on

*CAP-73*

**Asks.** Can this account hold an asset it could not hold before?

**The ledger's answer.** A trustline appears in the ledger entry changes with no change_trust operation to key on.

**Found at.** `meta ledger entry changes -> the created trustline entry and the asset it names. change_trust_operations is zero by construction here, since the guard requires the sole operation to be a host function invocation, so it is recorded and not graded`

**If a reader gets this wrong.** A wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- [`95401d6ba2ed205c9f7f39c0c24b49f34d7d2baaa60b9def85d619a48a5313f6`](https://horizon-testnet.stellar.org/transactions/95401d6ba2ed205c9f7f39c0c24b49f34d7d2baaa60b9def85d619a48a5313f6)

## H. What the operation does not say

### H1. Merge amount lives only in the result

*core*

**Asks.** How much was transferred by this account merge?

**The ledger's answer.** The amount exists only in the result; the operation names a destination and nothing else.

**Found at.** `result.tx_success[0].op_inner.account_merge.success, an int64 of stroops`

**If a reader gets this wrong.** A wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- [`4af62b0a17376d98322770d198f54f79072a7fc2ca26bf8b77cc8bf49ccb9b0c`](https://horizon-testnet.stellar.org/transactions/4af62b0a17376d98322770d198f54f79072a7fc2ca26bf8b77cc8bf49ccb9b0c)

### H2. Inner result fee is always zero

*CAP-15*

**Asks.** What fee did the inner transaction pay?

**The ledger's answer.** The specification defines the inner fee as always zero; the real fee is on the envelope.

**Found at.** `result.tx_fee_bump_inner_success.result.fee_charged, defined by the specification as always zero`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`4cd22db61b5e4b3c9950220e454a7455408398a99d887c08618c9ecd3fe418ed`](https://horizon-testnet.stellar.org/transactions/4cd22db61b5e4b3c9950220e454a7455408398a99d887c08618c9ecd3fe418ed)

### H3. One offer operation, many trades of mixed types

*CAP-38*

**Asks.** Which trades filled this offer operation?

**The ledger's answer.** One operation produces a variable-length list whose members are a union of claim atom types.

**Found at.** `result -> result.tx_success[0].op_inner.path_payment_strict_send.success.offers`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`f6f68e27178686c2375589d059ee63a3b95a55305829f6772927d083f2cc2e5c`](https://horizon-testnet.stellar.org/transactions/f6f68e27178686c2375589d059ee63a3b95a55305829f6772927d083f2cc2e5c)

### H4. Pool deposit that moves two balances at once

*CAP-38*

**Asks.** Which balances moved in this pool deposit?

**The ledger's answer.** A single operation moves two balances at once and alters the pool itself.

**Found at.** `meta ledger entry changes: the trustline entries for the issued asset and the pool share, and the account entry for the native leg`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`723fb6a0883d328c4a697502a373a8e8397de82330c1a9a9636e7acaa5214543`](https://horizon-testnet.stellar.org/transactions/723fb6a0883d328c4a697502a373a8e8397de82330c1a9a9636e7acaa5214543)

### H5. One transaction under two identities

*CAP-15*

**Asks.** Under which hash can this transaction be found?

**The ledger's answer.** One transaction answers to two hashes, and a user searching by the inner one must find it.

**Found at.** `both the fee-bump envelope hash and the inner transaction hash identify it`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`e6a988b9388e258b78385774af0844f3440bed94d37753829cdbe596785ad9ee`](https://horizon-testnet.stellar.org/transactions/e6a988b9388e258b78385774af0844f3440bed94d37753829cdbe596785ad9ee)
- [`1fece8098273723d4848da4645df2250a9b234260909635a26e4714bddee12fd`](https://horizon-testnet.stellar.org/transactions/1fece8098273723d4848da4645df2250a9b234260909635a26e4714bddee12fd)

### H6. Set-aside balance whose identity is only in the result

*CAP-23*

**Asks.** What is the identity of the balance this operation set aside?

**The ledger's answer.** The identity of the balance exists only in the result, and nothing can be claimed without it.

**Found at.** `result.tx_success[0].op_inner.create_claimable_balance.success, absent from the operation`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`8b72f92c7e313ddd7346b51c793684af3b04c0421e85e2d8701bf2d4d67e1d9e`](https://horizon-testnet.stellar.org/transactions/8b72f92c7e313ddd7346b51c793684af3b04c0421e85e2d8701bf2d4d67e1d9e)

### H7. Pool withdrawal whose amounts are only in the meta

*CAP-38*

**Asks.** How much of each asset actually came back out of this pool?

**The ledger's answer.** The operation names floors it would accept, and what actually came back is only in the meta.

**Found at.** `meta ledger entry changes: the balance deltas on the two returned legs, one a trustline and one the account entry`

**If a reader gets this wrong.** A wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- [`13e78f4b2f3226942bd11c5493e13988ba494faa86b7308655f36723ca4abd86`](https://horizon-testnet.stellar.org/transactions/13e78f4b2f3226942bd11c5493e13988ba494faa86b7308655f36723ca4abd86)

## X. Compositions

### X1. Fee-bumped payment to a muxed account

*CAP-15 + CAP-27*

**Asks.** Which hash identifies this transaction, who paid the fee, and which subaccount received the payment?

**The ledger's answer.** Three answers must be right at once: which hash, which payer, which subaccount.

**Found at.** `inner tx hash, tx_fee_bump.tx.fee_source, and the inner payment destination muxed id`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`4d0ce7951833fd2640d7b7fe3fd637d3a4f83f2f4938ac891145e28f0e80f5e3`](https://horizon-testnet.stellar.org/transactions/4d0ce7951833fd2640d7b7fe3fd637d3a4f83f2f4938ac891145e28f0e80f5e3)
- [`15074556cd8b2ea8ce8945acf4d22b146680f62b6b6c1a896364cea1e3201e3e`](https://horizon-testnet.stellar.org/transactions/15074556cd8b2ea8ce8945acf4d22b146680f62b6b6c1a896364cea1e3201e3e)

### X2. Clawback through a sponsored trustline

*CAP-33 + CAP-35*

**Asks.** Why did the balance fall, and who still holds the reserve?

**The ledger's answer.** The balance and the reserve are two separate books and only one of them moved.

**Found at.** `clawback operation for the balance, sponsoring id for the reserve, two separate books`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Partial coverage.** This capture carries no sponsorship: the trustline extension is v0 and neither account entry sponsors or is sponsored, before or after. So what it shows is a clawback that leaves the reserve books untouched, which is one half of the composition. A clawback against a genuinely sponsored trustline is not yet captured.

**Captured from.**

- [`e3b4bc563fc1ab05703f449770115914e0eefd216dc5f3f56ff959bf80fed70f`](https://horizon-testnet.stellar.org/transactions/e3b4bc563fc1ab05703f449770115914e0eefd216dc5f3f56ff959bf80fed70f)

### X3. Path payment through a pool to a muxed account

*CAP-38 + CAP-27*

**Asks.** What route filled this payment, and which subaccount received it?

**The ledger's answer.** A pool filled the payment and the subaccount number survives only in the envelope.

**Found at.** `result.tx_success[0].op_inner.path_payment_strict_send.success.offers -> liquidity_pool, and the envelope destination muxed id`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`7d1e7734728be872f9c865f92ce83682e8982f2b1da131715ea9b3a99fbea2ce`](https://horizon-testnet.stellar.org/transactions/7d1e7734728be872f9c865f92ce83682e8982f2b1da131715ea9b3a99fbea2ce)

### X4. Claimable balance created by a differing source, then clawed back

*CAP-23 + CAP-35*

**Asks.** Who created this set-aside balance, and what became of it?

**The ledger's answer.** Two assumptions fail together: who created it, and that it would eventually be claimed.

**Found at.** `the creating operation's own source_account, then clawback_claimable_balance`

**If a reader gets this wrong.** A wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- [`8567e0fbf96a3a418242c792d89070740f4bd6bd41cf10a7522b415056ca37cd`](https://horizon-testnet.stellar.org/transactions/8567e0fbf96a3a418242c792d89070740f4bd6bd41cf10a7522b415056ca37cd)
- [`aa05ff5ab5cfa7d019c4da76898d71389476e3087d142028f896a020783ac8e2`](https://horizon-testnet.stellar.org/transactions/aa05ff5ab5cfa7d019c4da76898d71389476e3087d142028f896a020783ac8e2)

