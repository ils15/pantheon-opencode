// Polyglot SWE-eval fixture: Go equivalent of swe-02-invoice-cents-rounding.
//
// Self-contained program with its own assertions. Exit 0 means every check
// held; any mismatch prints to stderr and exits 1. The harness
// (`runPolyglotTask`) is the only intended caller. Stdlib only — no module
// file or network access is required (`go run main.go` in this directory).
package main

import (
	"fmt"
	"math"
	"os"
)

type lineItem struct {
	priceUsd float64
	qty      int
}

// lineTotalCents converts a USD price to integer cents before multiplying,
// so totals never accumulate IEEE-754 drift (0.1 + 0.2 must stay 0.30).
func lineTotalCents(it lineItem) int {
	return int(math.Round(it.priceUsd*100)) * it.qty
}

func computeInvoiceTotalCents(items []lineItem) int {
	total := 0
	for _, it := range items {
		total += lineTotalCents(it)
	}
	return total
}

func fail(format string, args ...any) {
	fmt.Fprintf(os.Stderr, "go invoice fixture FAIL: "+format+"\n", args...)
	os.Exit(1)
}

func main() {
	cases := []struct {
		items    []lineItem
		expected int
		label    string
	}{
		{[]lineItem{{0.1, 1}, {0.2, 1}}, 30, "0.1 + 0.2 stays exactly 30 cents"},
		{[]lineItem{{19.99, 3}}, 5997, "3 x 19.99 is 5997 cents"},
		{[]lineItem{{2.675, 1}}, 268, "half-cent price rounds to nearest cent"},
		{[]lineItem{}, 0, "empty invoice totals zero cents"},
	}
	for _, tc := range cases {
		if got := computeInvoiceTotalCents(tc.items); got != tc.expected {
			fail("%s: got %d cents, want %d", tc.label, got, tc.expected)
		}
	}
	fmt.Println("go invoice fixture OK")
}
