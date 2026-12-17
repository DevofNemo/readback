// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Sightings: real, published defects, turned into checks.
//
// The corpus asks whether software reads stored ledger bytes correctly. These
// ask something narrower and, for a maintainer, more convincing: does the kit
// catch a defect that was genuinely in this library, on the release it was in,
// and stop reporting it on the release that fixed it?
//
// A conformance kit that finds nothing anyone has confirmed is hard to trust.
// A kit that reproduces a known defect on the exact release before its fix, and
// clears it on the release after, has demonstrated it measures something real.
//
// These are API-level vectors rather than stored XDR, because that is what
// these three defects are: a comparison, an identifier parser and a conversion.
// They are kept apart from the corpus for that reason, and reported apart.
//
// Each check reports:
//   { mishandled: '...' }  the defect is present in this build
//   { ok: '...' }          this build handles it
//   { refused: '...' }     this build rejects the input, which is a fix
//   throws                 recorded against the build, not against the check

export const sightings = [
  {
    id: 'js-stellar-sdk#1766',
    title: 'Asset issuers and ScVal map keys ordered as text, not as the network orders them',
    affects: 'up to 17.2.0',
    fixed_in: '17.2.1',
    // "fix: order asset issuers and ScVal map keys the way the network does"
    // in the 17.2.1 changelog. Asset.compare ordered two assets sharing a code
    // by their strkey text rather than by the issuers' key bytes, and the two
    // orders can differ, so some valid pairs were rejected.
    why_it_matters:
      'Pool ids are derived from the asset pair in network order. Ordering by the printed '
      + 'strkey instead of the key bytes yields a different pair order for some issuers, so a '
      + 'valid pool is rejected or a wrong id is computed.',
    check(sdk) {
      const { Asset, Keypair, LiquidityPoolAsset, getLiquidityPoolId } = sdk;

      // Find two issuers whose strkey order and raw key-byte order disagree.
      // They are not rare: the strkey is a checksummed base32 encoding of the
      // key, so its lexical order is not the order of the bytes underneath.
      let a = null;
      let b = null;
      for (let i = 0; i < 4000 && !a; i += 1) {
        const one = Keypair.random();
        const two = Keypair.random();
        const byText = one.publicKey() < two.publicKey() ? -1 : 1;
        const byBytes = Buffer.compare(
          Buffer.from(one.rawPublicKey()), Buffer.from(two.rawPublicKey()));
        if (byText !== Math.sign(byBytes)) { a = one; b = two; }
      }
      if (!a) return { ok: 'no disagreeing pair found in this sample, inconclusive' };

      // In network order the pair is sorted by the issuers' key bytes.
      const byBytes = Buffer.compare(Buffer.from(a.rawPublicKey()), Buffer.from(b.rawPublicKey()));
      const first = byBytes < 0 ? a : b;
      const second = byBytes < 0 ? b : a;

      const assetA = new Asset('POOL', first.publicKey());
      const assetB = new Asset('POOL', second.publicKey());

      try {
        const pool = new LiquidityPoolAsset(assetA, assetB, 30);
        getLiquidityPoolId('constant_product', pool.getLiquidityPoolParameters());
      } catch (e) {
        return {
          mishandled: 'a pair in network byte order was rejected as out of order: '
            + String(e.message).slice(0, 120),
        };
      }

      // And the comparison itself must agree with the byte order.
      const compared = Math.sign(Asset.compare(assetA, assetB));
      if (compared !== -1) {
        return { mishandled: `Asset.compare returned ${compared} for a pair that is in byte order` };
      }
      return { ok: 'the pair in network byte order is accepted and compares in that order' };
    },
  },

  {
    id: 'js-stellar-sdk#1785',
    title: 'A muxed account accepted any string BigInt would parse, and reported it back as typed',
    affects: 'up to 17.2.1',
    fixed_in: '17.3.0',
    // "MuxedAccount returns the ID in canonical form from id(). Before, any
    // string that BigInt() accepts passed, such as '0x10', ' 16 ' or ''."
    why_it_matters:
      'Two objects for the same M-address could report different ids, and an empty string '
      + 'silently became id 0. For a custodian the id is the customer, so two spellings of one '
      + 'customer, or a customer silently becoming customer zero, is a reconciliation break.',
    check(sdk) {
      const { MuxedAccount, Account, Keypair } = sdk;
      const base = new Account(Keypair.random().publicKey(), '1');

      const hex = (() => {
        try { return new MuxedAccount(base, '0x10'); } catch (e) { return e; }
      })();
      if (hex instanceof Error) {
        return { refused: 'a hexadecimal id is rejected before it is parsed' };
      }

      const reported = hex.id();
      if (String(reported) === '0x10') {
        return { mishandled: `id() returned "${reported}" as typed rather than in canonical form` };
      }
      const decimal = new MuxedAccount(base, '16');
      if (hex.accountId() !== decimal.accountId()) {
        return { mishandled: 'two spellings of one id produced two different M-addresses' };
      }
      return { ok: `a hexadecimal id was normalised to ${reported}` };
    },
  },

  {
    id: 'js-stellar-sdk#1789',
    title: 'scValToNative silently dropped map entries whose keys print the same',
    affects: 'up to 17.2.1',
    fixed_in: '17.3.0',
    // "scValToNative() converts an scvMap into a plain object with
    // Object.fromEntries. Object keys are strings, so keys of different ScVal
    // types that print the same, such as u32 1, string '1' and symbol '1',
    // become one property. The last entry wins and the others are dropped
    // without an error."
    why_it_matters:
      'A contract map with a u32 key 1 and a string key "1" holds two entries. The conversion '
      + 'returned one, with no error, so anything built on it reports fewer entries than the '
      + 'ledger contains and cannot tell that it is doing so.',
    check(sdk) {
      const { xdr, scValToNative } = sdk;

      const map = xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: xdr.ScVal.scvU32(1), val: xdr.ScVal.scvU32(10) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvString('1'), val: xdr.ScVal.scvU32(20) }),
      ]);

      let native;
      try {
        native = scValToNative(map);
      } catch (e) {
        return { refused: `the conversion refuses the collision: ${String(e.message).slice(0, 110)}` };
      }

      const kept = Object.keys(native ?? {}).length;
      if (kept < 2) {
        return {
          mishandled: `a two-entry map converted to ${kept} entr${kept === 1 ? 'y' : 'ies'}: `
            + `${JSON.stringify(native)}`,
        };
      }
      return { ok: `both entries survived the conversion: ${JSON.stringify(native)}` };
    },
  },
];

/** The SDK builds this kit checks, newest last. */
export const builds = [
  { id: '17.2.0', module: 'sdk1720' },
  { id: '17.2.1', module: 'sdk1721' },
  { id: '17.3.0', module: 'sdk1730' },
  { id: '17.5.0', module: '@stellar/stellar-sdk' },
];
