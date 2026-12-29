# stellar-sdk.min.js is not this project's code

It is the browser build of @stellar/stellar-sdk 17.5.0, published by the
Stellar Development Foundation under the Apache License 2.0, a copy of which is
beside it in stellar-sdk.LICENSE.txt. It also contains code from 10 other packages,
whose licences are in stellar-sdk.THIRD-PARTY.txt. It is copied here from node_modules by
scripts/build-try.mjs rather than loaded from a CDN, so that the try page keeps
working when a CDN does not and so that what runs in a visitor's browser is a
version this repository can name. Do not edit it: run the build.
