package market

import (
	"bytes"
	"encoding/json"
	"math"
)

// Bar is one adjusted end-of-day price bar.
type Bar struct {
	Date   string
	Open   float64
	High   float64
	Low    float64
	Close  float64
	Volume int64
}

// MarshalJSON emits the app.thesocialwire.market.defs#bar wire shape.
func (b Bar) MarshalJSON() ([]byte, error) {
	return json.Marshal(struct {
		Date   string  `json:"date"`
		Open   Decimal `json:"open"`
		High   Decimal `json:"high"`
		Low    Decimal `json:"low"`
		Close  Decimal `json:"close"`
		Volume int64   `json:"volume"`
	}{b.Date, Decimal(b.Open), Decimal(b.High), Decimal(b.Low), Decimal(b.Close), b.Volume})
}

// encodeBars stores bars as positional rows, roughly a third the size of objects.
func encodeBars(bars []Bar) ([]byte, error) {
	rows := make([][6]any, len(bars))
	for i, bar := range bars {
		rows[i] = [6]any{bar.Date, round(bar.Open), round(bar.High), round(bar.Low), round(bar.Close), bar.Volume}
	}
	return json.Marshal(rows)
}

// decodeBars reverses encodeBars; malformed rows are skipped.
func decodeBars(raw []byte) ([]Bar, error) {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var rows [][]any
	if err := decoder.Decode(&rows); err != nil {
		return nil, err
	}
	bars := make([]Bar, 0, len(rows))
	for _, row := range rows {
		if len(row) != 6 {
			continue
		}
		date, ok := row[0].(string)
		values := [5]float64{}
		for i := range values {
			number, isNumber := row[i+1].(json.Number)
			value, err := number.Float64()
			ok = ok && isNumber && err == nil
			values[i] = value
		}
		if !ok || values[3] <= 0 {
			continue
		}
		bars = append(bars, Bar{Date: date, Open: values[0], High: values[1], Low: values[2], Close: values[3], Volume: int64(values[4])})
	}
	return bars, nil
}

func round(value float64) float64 { return math.Round(value*10_000) / 10_000 }
