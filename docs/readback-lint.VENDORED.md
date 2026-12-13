# readback-lint.wasm is built, not written

It is linter/ compiled with GOOS=js GOARCH=wasm by scripts/build-try.mjs, so that
Go source dropped on the try page is read in the visitor's browser and never
leaves it. Rebuild it by running that script with Go installed; do not edit it.

wasm_exec.js beside it is part of the Go distribution (go version go1.24.7 linux/amd64), published
by the Go authors under the BSD 3-clause licence in wasm_exec.LICENSE.txt. It is
the runtime shim every Go WebAssembly build needs, and is copied from GOROOT
rather than written here.
