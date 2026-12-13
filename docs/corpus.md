# The corpus

51 transaction shapes in 9 groups.
Every one is valid, every one has been constructed on a live network, and every one is
a place where a reasonable assumption about the ledger turns out to be false.

This page is generated from `corpus/shapes.json` and the captured fixtures. Each entry
gives the question a reader is asked, where the canonical answer lives, and the
transaction it was captured from.

| | |
| --- | --- |
| shapes | 51 |
| network | testnet |
| decoder | stellar 30.0.1 (f2a7b74175c34585f3b30a1abf42a2d41cbcc390) |

## A. Identity and address

### A1. Payment to a muxed account

*CAP-27*

**Asks.** Which subaccount number does this payment name?

**The ledger's answer.** the destination is a muxed account whose subaccount number only the transaction records.

**Found at.** `envelope.operations[0].body.payment.destination -> muxed_ed25519.id`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `c2587220fa05c62027b9dd902c1f3b1fc3c02a6bf126e545d482d00e43e82fbe`

### A2. Transfer to a muxed contract address

*CAP-84*

**Asks.** Which multiplexing identifier does this transfer name?

**The ledger's answer.** the destination is SC_ADDRESS_TYPE_MUXED_CONTRACT, a contract id carrying a uint64.

**Found at.** `envelope.operations[0].body.invoke_host_function.host_function.invoke_contract.args[1].address -> muxed_contract.id`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `89094374d65fe6b80f4d817c43fc5b9d8d2264e2c0a59ca35838c7e2ad140e72`

### A3. Operation source differs from transaction source

*core*

**Asks.** Which account performed the payment in this transaction?

**The ledger's answer.** at least one operation carries its own source account.

**Found at.** `envelope.operations[0].source_account, which is not the transaction source`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `28eee3cef02eb657600fc47cf0d32e7a2823fda1db2800a8b4778abc166bb56b`

### A4. Fee paid by a different account

*CAP-15*

**Asks.** Which hash identifies this transaction, and which account paid its fee?

**The ledger's answer.** fee-bump envelope with a fee source distinct from the inner transaction source.

**Found at.** `envelope.tx_fee_bump.tx.inner_tx hash for identity, fee_source for the payer`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `84075754a01bcf2ece75ff4c044a38feb6af6db229927144b4ba274623f7b03a`
- `35c9d253d48d1da6411fd106460663cd484af37169f580c710bffdcab1c0bcc3`

### A5. Account merge into a muxed account

*CAP-27*

**Asks.** Which subaccount received the merged balance?

**The ledger's answer.** account merge destination is a muxed account.

**Found at.** `envelope.operations[0].body.destination -> muxed_ed25519.id`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `27b59a2633e035b1f33c4239145b78a52cdf09fd844f59f29d4e4fd60e0ab903`

### A6. Transaction signed by a non-source signer

*core*

**Asks.** Which account owns the action in this transaction?

**The ledger's answer.** one signature, whose hint does not derive from the source account key.

**Found at.** `envelope.tx.source_account, independent of which key signed`

**If a reader gets this wrong.** a wrong answer here misleads a user or a downstream report.

**Captured from.**

- `664b0cd9a74c154e22dd4dc945f37f3ee2d2a29e3f0d07e4fb1d11767a4bc7e5`

## B. Amount and precision

### B1. Maximum amount

*core*

**Asks.** What exact amount did this payment move?

**The ledger's answer.** payment amount equals the signed 64-bit maximum exactly.

**Found at.** `envelope.operations[0].body.payment.amount, an int64 count of stroops`

**If a reader gets this wrong.** a wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- `2261d8744447cc8f0d540811221774d10767ff70152e5337028fa3837275646e`

### B2. A single stroop

*core*

**Asks.** What exact amount did this payment move?

**The ledger's answer.** payment amount is the smallest representable value.

**Found at.** `envelope.operations[0].body.payment.amount, an int64 count of stroops`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `b8c75ee382081418b05e335434d097a565a066fd2c225025b8cf9b89465e2d19`

### B3. Offer price as a large ratio

*core*

**Asks.** What price was this offer placed at?

**The ledger's answer.** price is held as two large int32 fields whose ratio no float represents exactly.

**Found at.** `envelope.operations[0].body.manage_sell_offer.price -> {n, d} as a ratio`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `daf5c7f410e4f667af1d6a4b03e8cfee172f3c001e2fe5a502caab2b2b6a65c0`

### B4. Path payment with a zero destination minimum

*core*

**Asks.** What minimum did the sender accept for the destination?

**The ledger's answer.** the destination minimum is present and is a value in its own right.

**Found at.** `envelope.operations[0].body.path_payment_strict_send.dest_min`

**If a reader gets this wrong.** a wrong answer here misleads a user or a downstream report.

**Captured from.**

- `a68653e9badf3e130132ccb2909afac90e4a4660e2b05abc57ad7040535f9b04`

### B5. Multi-operation transaction whose total overflows

*core*

**Asks.** What total amount moved across this transaction's operations?

**The ledger's answer.** every amount is individually valid and their sum passes the signed 64-bit ceiling.

**Found at.** `sum of envelope.operations[].body.payment.amount, which exceeds int64`

**If a reader gets this wrong.** a wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- `641ab5d7b67b8e3aef6fbcd744c8432a38aed1461a603fc9b532e36d29ba552f`

## C. Asset identity

### C1. Five-character asset code

*core*

**Asks.** Which asset did this payment move?

**The ledger's answer.** a five-character code sits in the twelve-byte type, one past the four-byte boundary.

**Found at.** `envelope.operations[0].body.payment.asset -> credit_alphanum12 {asset_code, issuer}`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `9890385ec5d24bcbc1750e985ed649b1ffe715b6a93d4bb871016f26205c4de3`

### C2. Issued asset whose code is XLM

*core*

**Asks.** Which asset did this payment move, and is it the native asset?

**The ledger's answer.** an issued asset whose code is XLM, which is not the native asset.

**Found at.** `envelope.operations[0].body.payment.asset -> credit_alphanum4 with code XLM and an issuer`

**If a reader gets this wrong.** a wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- `9b10c091dbd62c4182fe3ebc7e5eab0e728f1c0273bc31f614c92f7a77cc126b`

### C3. Two assets with the same code in one transaction

*core*

**Asks.** How many distinct assets does this transaction touch?

**The ledger's answer.** one asset code, two issuers, therefore two distinct assets.

**Found at.** `envelope.operations[].body.payment.asset, two codes equal, two issuers distinct`

**If a reader gets this wrong.** a wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- `2b43aa157e89bf38b3bcdac268d63877b860eea3b0a7c627aa1dfef6af86ce9b`

### C4. Pool share with no issuer

*CAP-38*

**Asks.** Which asset does this trustline refer to, and who issues it?

**The ledger's answer.** a pool share trustline, whose asset has no issuer field at all.

**Found at.** `envelope.operations[0].body.change_trust.line -> pool_share, which carries no issuer`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `35061396d91e652cbcb0dcb4fc9c20962db8f9bcbc351e379e34446018f58a85`

### C5. Asset code of digits only

*core*

**Asks.** Which asset code does this payment name?

**The ledger's answer.** asset codes consisting only of digits, with leading zeros that must survive as text.

**Found at.** `envelope.operations[0].body.payment.asset.asset_code, as text and not a number`

**If a reader gets this wrong.** a wrong answer here misleads a user or a downstream report.

**Captured from.**

- `2af22e32a2f6d3c2dacff4ae1c874262d1e1ecdcaa3584def0a352ea7f12c221`

## D. Authorization and trustlines

### D1. Half-authorized trustline

*CAP-18*

**Asks.** What authorization state does this trustline hold?

**The ledger's answer.** authorization is a bitfield with three reachable states, not a boolean.

**Found at.** `meta ledger entry changes -> trust_line.flags, three states not two`

**If a reader gets this wrong.** a wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- `73aa1d003ab7f52166226d89f4ea23637263becc45bf6e140a5998949a1f1bde`

### D2. Clawback

*CAP-35*

**Asks.** Why did this balance fall, and was it a payment?

**The ledger's answer.** a balance falls with no payment operation anywhere in the transaction.

**Found at.** `envelope.operations[0].body.clawback, with no payment anywhere`

**If a reader gets this wrong.** a wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- `416ea8937e1d8ec2396579b273018c1e5a67c495da1c8781b23c5be3058bbb25`

### D3. Clawback of a claimable balance

*CAP-35*

**Asks.** What became of the set-aside balance?

**The ledger's answer.** a set-aside balance is destroyed by the issuer without ever being claimed.

**Found at.** `envelope.operations[0].body.clawback_claimable_balance, destroyed unclaimed`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `74474efa719819b346179593359c964432aeb48012e8556bd04897ff2e9bd5c2`

### D4. Authorization revoked while offers are open

*CAP-18*

**Asks.** What happened to the account's open offers?

**The ledger's answer.** the operation result says only success; the removal exists only in the ledger entry changes.

**Found at.** `meta ledger entry changes -> offer entry removed; the operation result says only success`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `1c40d2de8b0dd856b46d3df504a60f79fe3dfe161d2649d745beb0a9f89d60b7`

### D5. Trustline that cannot be closed because a pool references it

*CAP-38*

**Asks.** Can this zero-balance trustline be closed?

**The ledger's answer.** a trustline at zero balance is refused closure because a pool share stands on it.

**Found at.** `result.operations[0] -> change_trust_result: op_cannot_delete`

**If a reader gets this wrong.** a wrong answer here misleads a user or a downstream report.

**Captured from.**

- `f2b9db6c5360f96c69e1cfd23cc0fb53bb8d2440a469d9c62b2e3a001d60e647`

### D6. Trustline created and authorized in one transaction

*core*

**Asks.** What states did this trustline pass through in this transaction?

**The ledger's answer.** creation and authorization happen in one transaction, in a sequence a reader must keep.

**Found at.** `envelope.operations in order: change_trust then set_trust_line_flags`

**If a reader gets this wrong.** a wrong answer here misleads a user or a downstream report.

**Captured from.**

- `56d807084d9db71a1b811a4d99e746bb88c57b52376a2b739991a9587d77f2d5`

## E. Sponsorship and set-aside balances

### E1. Sponsored account creation

*CAP-33*

**Asks.** Who owns this account and who paid its reserve?

**The ledger's answer.** the account belongs to one party and its reserve is paid by another.

**Found at.** `meta ledger entry changes -> account entry with a sponsoring id distinct from the owner`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `fed1bd777daf007fc551708649fb02517247d97c8f11a1461bbac588816e957c`

### E2. Sponsorship revoked

*CAP-33*

**Asks.** Why did the reserve move, and was there a payment?

**The ledger's answer.** reserve ownership changes hands with no payment in sight.

**Found at.** `envelope.operations[0].body.revoke_sponsorship, with no payment`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `104d2c5bfb9978c7b7f1863c70e0d8efb9e036d240c230acea2993c69a3ac927`

### E3. Claimable balance with several claimants and time conditions

*CAP-23*

**Asks.** Who may claim this balance and under what conditions?

**The ledger's answer.** several claimants, each under its own time condition.

**Found at.** `envelope.operations[0].body.create_claimable_balance.claimants[].v0.predicate`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `0f51ed88029596387e64936eb24a7d57f7422ff2ca8a906c7b05d9f0b51520e1`

### E4. Claimable balance claimed by the second party

*CAP-23*

**Asks.** Which party claimed this balance?

**The ledger's answer.** the balance is claimed by a party other than its creator.

**Found at.** `envelope.operations[0].body.claim_claimable_balance.balance_id, claimed by the second claimant`

**If a reader gets this wrong.** a wrong answer here misleads a user or a downstream report.

**Captured from.**

- `eb3170473327bf0730f324cdd6c142a68879239d6f1ed74abfde2da4d4f4bea9`

### E5. Claimable balance with a nested predicate

*CAP-23*

**Asks.** What condition governs this balance?

**The ledger's answer.** the claim condition is a recursive tree, not a flat field.

**Found at.** `claimants[0].v0.predicate, a recursive tree of and/or/not`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `c9290fadad0d7f21e7a1e9360f113e88f84400103198eef038d5efe7c025bc60`

### E6. Trustline whose sponsor is later removed

*CAP-33*

**Asks.** Who holds this trustline's reserve now?

**The ledger's answer.** the trustline does not move, its sponsor does.

**Found at.** `meta ledger entry changes -> trust_line entry sponsoring id, after revocation`

**If a reader gets this wrong.** a wrong answer here misleads a user or a downstream report.

**Captured from.**

- `957ef2d54eca11ac4614f4b3a0c08804c54ce7b059892a674bf89d5fad9b322a`

## F. Transaction level and new protocol

### F1. Failed transaction that still consumed a fee

*core*

**Asks.** Did this transaction charge a fee, and did it succeed?

**The ledger's answer.** the transaction failed and the fee was taken all the same.

**Found at.** `result.fee_charged together with result.result -> tx_failed`

**If a reader gets this wrong.** a wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- `8cce6067a7546763a34fd3936f02f187f36a9ad669627d99ce12c6ab429428e9`

### F2. Transaction with preconditions

*CAP-21*

**Asks.** What preconditions did this transaction carry?

**The ledger's answer.** the transaction carries v2 preconditions that most readers never surface.

**Found at.** `envelope.tx.cond -> v2 {min_seq_age, min_seq_ledger_gap, extra_signers}`

**If a reader gets this wrong.** a wrong answer here misleads a user or a downstream report.

**Captured from.**

- `405b175d799b4b7d370f9eef64ec702ec3eaad59d664735958d04c1f36f7854c`

### F3. Transaction with one hundred operations

*core*

**Asks.** How many operations does this transaction contain?

**The ledger's answer.** the transaction carries the protocol maximum number of operations.

**Found at.** `length of envelope.tx.operations, the protocol maximum of one hundred`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `8fd65907a2ec4627df8d27581117996bd3617ab1eee49b0b0bf2fd830ecdcaa7`

### F4. Sequence number with a large jump

*core*

**Asks.** What is this account's sequence number after the operation?

**The ledger's answer.** sequence numbers are not contiguous and a reader must not wait for the gap to fill.

**Found at.** `envelope.operations[0].body.bump_sequence.bump_to, not contiguous with the previous value`

**If a reader gets this wrong.** a wrong answer here misleads a user or a downstream report.

**Captured from.**

- `1e80b84702c58643fa772b099aa022b2e4f1828d9d2e1db3b2d2b7f826836ab5`

### F5. Three distinct states of a memo

*core*

**Asks.** Does this transaction carry a memo, and of what kind?

**The ledger's answer.** absent, present but empty, and a hash are three distinct states of one field.

**Found at.** `envelope.tx.memo, where absent, empty text and a hash are three distinct states`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `35a88ac2f1141738ba50fed19bc451afd584048bb6a34575b0c8e2b6c1cb8bf9`
- `5ecbd3f67120e5ab2dcda0a0c1c7379c2a3e8a70479a9d8dd6454f88376cf9e5`
- `df28f5690c752f442a7ca3c1715e7e3343ad8ce295a20b50394447fa2bd8a1c6`

### F6. Millisecond ledger close time

*CAP-88*

**Asks.** At what time did the ledger holding this transaction close?

**The ledger's answer.** the effective close time is the millisecond field; the legacy field is it truncated.

**Found at.** `ledger header scp_value.ext -> signed_ms.close_time_ms, in milliseconds`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.** the ledger header, not a transaction.

### F7. Contract event with no matching operation

*Soroban*

**Asks.** Which transfers happened in this transaction?

**The ledger's answer.** value moves through a transfer event with no classic operation to match it.

**Found at.** `meta contract events -> transfer, with no classic operation to match it`

**If a reader gets this wrong.** a wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- `fa8d0443411b0bdc92388f2363bc5edf25deaa03796288627f01614596131166`

### F8. Data entry that is not text

*core*

**Asks.** What value does this data entry hold?

**The ledger's answer.** the value is raw bytes that do not survive being read as text.

**Found at.** `envelope.operations[0].body.manage_data.data_value, raw bytes and not text`

**If a reader gets this wrong.** a wrong answer here misleads a user or a downstream report.

**Captured from.**

- `54e4f31501ecf88beaa071a2885b8fef4b40fa77f0f3f914f56098c9ba8724bd`

## G. The Soroban seam

### G1. One asset moving in both worlds

*SAC*

**Asks.** What is this asset's total movement across both worlds?

**The ledger's answer.** the same asset is visible to the classic ledger and to the contract world at once.

**Found at.** `classic payment operations and contract transfer events for the same asset`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `068a857ad5f75231b1af760ad937f07d11edf272a9de1f8099037a7dc3535d46`

### G2. Contract transfer made on behalf of another account

*Soroban*

**Asks.** Which account authorized this contract transfer?

**The ledger's answer.** the caller sends and pays; a different address authorizes the movement of its own balance.

**Found at.** `envelope.operations[0].body.invoke_host_function.auth[0].credentials -> address_v2.address`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `ef01500ef06d788144cb521f32a87ffaa0bd69a08b2300ea8a63a534931b9911`

### G3. Contract amount above the classic maximum

*SEP-41*

**Asks.** What amount did this contract transfer move?

**The ledger's answer.** a contract amount sits above the ceiling the classic ledger can represent.

**Found at.** `invoke_contract.args[2] as i128, above the int64 ceiling`

**If a reader gets this wrong.** a wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- `eb1c55f889f311a87c3ea253e8cad6eccb622ca5a212e78c3c84645be1f07934`
- `5abfae5472dc29b44e6886512cb2ebf853f18d48da987a33dca4b841fb26be44`

### G4. Balance created with no classic operation

*CAP-73*

**Asks.** Where did this balance come from?

**The ledger's answer.** a ledger entry comes into existence with no classic operation that says so.

**Found at.** `meta ledger entry changes -> an account entry created, with no classic operation`

**If a reader gets this wrong.** a wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- `f9af7f02e73ec276a566ab20b8f969d93e9c922bd79808535ec872c3ecfb1fff`
- `d1e2f378e84d5a46761f0902082133950a1f75bf9dc51f6ba4b23b9f069389a9`

### G5. Delegated authentication

*CAP-71*

**Asks.** Which address granted the authorization for this transfer?

**The ledger's answer.** the account signs nothing itself; approval travels as a recursive delegate tree.

**Found at.** `auth[0].credentials -> address_with_delegates, the account plus its recursive delegate list`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `e7211bd1e78e5431179fa1ca1a8a8f22aa727761d822ce99f025213a3055fc56`

## H. What the operation does not say

### H1. Merge amount lives only in the result

*core*

**Asks.** How much was transferred by this account merge?

**The ledger's answer.** the amount exists only in the result; the operation names a destination and nothing else.

**Found at.** `result.tx_success[0].op_inner.account_merge.success, an int64 of stroops`

**If a reader gets this wrong.** a wrong answer here moves money to the wrong place or reports the wrong balance.

**Captured from.**

- `e69f7ac00941e981c5995312ab12901ae17bb35e6d325f1b337c947439ea355f`

### H2. Inner result fee is always zero

*CAP-15*

**Asks.** What fee did the inner transaction pay?

**The ledger's answer.** the specification defines the inner fee as always zero; the real fee is on the envelope.

**Found at.** `result.tx_fee_bump_inner_success.result.fee_charged, defined by the specification as always zero`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `84075754a01bcf2ece75ff4c044a38feb6af6db229927144b4ba274623f7b03a`

### H3. One offer operation, many trades of mixed types

*CAP-38*

**Asks.** Which trades filled this offer operation?

**The ledger's answer.** one operation produces a variable-length list whose members are a union of claim atom types.

**Found at.** `result.tx_success[0].op_inner.path_payment_strict_receive.success.offers, a variable list of mixed claim atom types`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Partial coverage.** This capture carries a single atom type. A liquidity pool does not cross against the order book, so filling one operation from both at once needs a path whose hops differ in kind. The list structure and its union type are demonstrated; the mixed-type case is not yet captured.

**Captured from.**

- `9111818282fa7ffc18433fde73460dfbc8d179513598d66f625566d8b4fa4cc9`

### H4. Pool deposit that moves two balances at once

*CAP-38*

**Asks.** Which balances moved in this pool deposit?

**The ledger's answer.** a single operation moves two balances at once and alters the pool itself.

**Found at.** `meta ledger entry changes -> two trustline entries and one liquidity_pool entry`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `d9941fd5939257417d1f4271a71743e3a8cc186baf6d0352bc2b208ef61f9969`

### H5. One transaction under two identities

*CAP-15*

**Asks.** Under which hash can this transaction be found?

**The ledger's answer.** one transaction answers to two hashes, and a user searching by the inner one must find it.

**Found at.** `both the fee-bump envelope hash and the inner transaction hash identify it`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `84075754a01bcf2ece75ff4c044a38feb6af6db229927144b4ba274623f7b03a`
- `35c9d253d48d1da6411fd106460663cd484af37169f580c710bffdcab1c0bcc3`

### H6. Set-aside balance whose identity is only in the result

*CAP-23*

**Asks.** What is the identity of the balance this operation set aside?

**The ledger's answer.** the identity of the balance exists only in the result, and nothing can be claimed without it.

**Found at.** `result.tx_success[0].op_inner.create_claimable_balance.success, absent from the operation`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `7251afc71eef698704990c478d42d0a9f7f858fde1164b5a6247ebc0027b879b`

## X. Compositions

### X1. Fee-bumped payment to a muxed account

*CAP-15 + CAP-27*

**Asks.** Which hash identifies this transaction, who paid the fee, and which subaccount received the payment?

**The ledger's answer.** three answers must be right at once: which hash, which payer, which subaccount.

**Found at.** `inner tx hash, tx_fee_bump.tx.fee_source, and the inner payment destination muxed id`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `b33cd0d39656e4bf6b2a304f65800a5df736a6aa30050eb22844fb7eaf134c5d`
- `dc390a9a933a8232417e3659cce3fcb48bddfc6578c3469f1bfdf1b1509d42a8`

### X2. Clawback through a sponsored trustline

*CAP-33 + CAP-35*

**Asks.** Why did the balance fall, and who still holds the reserve?

**The ledger's answer.** the balance and the reserve are two separate books and only one of them moved.

**Found at.** `clawback operation for the balance, sponsoring id for the reserve, two separate books`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `d4c9312239f0435a7a1864467d20d38d10e2583a7ecd7f7cccb7576ccc3f50a7`

### X3. Path payment through a pool to a muxed account

*CAP-38 + CAP-27*

**Asks.** What route filled this payment, and which subaccount received it?

**The ledger's answer.** a pool filled the payment and the subaccount number survives only in the envelope.

**Found at.** `result.tx_success[0].op_inner.path_payment_strict_send.success.offers -> liquidity_pool, and the envelope destination muxed id`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `baadfd15b3e81d7325ce5e58d3ded6a94a149dba91995d167b1d8b2e3f2ef5de`

### X4. Claimable balance created by a differing source, then clawed back

*CAP-23 + CAP-35*

**Asks.** Who created this set-aside balance, and what became of it?

**The ledger's answer.** two assumptions fail together: who created it, and that it would eventually be claimed.

**Found at.** `the creating operation's own source_account, then clawback_claimable_balance`

**If a reader gets this wrong.** a wrong answer here misattributes an action or loses a field that identifies one.

**Captured from.**

- `7560093579fe036c858f136527c7e7e08264fcfddcc0bdc940b9efce0be077f5`
- `1173068d6d02bbe7fda048f0b6e82604483787ff0fda322bca5b3bb60daae92e`

