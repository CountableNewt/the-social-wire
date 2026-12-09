package market

import (
	"encoding/json"
	"strconv"
)

// Decimal serializes as a JSON string: Lexicon has no floating-point type, so
// prices cross the wire as base-10 strings such as "241.06".
type Decimal float64

func (d Decimal) MarshalJSON() ([]byte, error) {
	return json.Marshal(strconv.FormatFloat(round(float64(d)), 'f', -1, 64))
}

func (d *Decimal) UnmarshalJSON(raw []byte) error {
	var text string
	if err := json.Unmarshal(raw, &text); err != nil {
		return err
	}
	value, err := strconv.ParseFloat(text, 64)
	*d = Decimal(value)
	return err
}
