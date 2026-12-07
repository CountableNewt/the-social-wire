package scheduledata

import "context"

// CalendarMirror is a retryable projection, never another publishing job.
type CalendarMirror struct {
	OperatorDID string
	ScheduleURI string
	NextCheckAt string
	EventCID    string
}

func (s *Store) BindCalendarMirror(ctx context.Context, operator, scheduleURI, stamp string) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO calendar_mirrors(operator_did,schedule_uri,next_check_at,event_cid) VALUES(?,?,?,'') ON CONFLICT(operator_did,schedule_uri) DO NOTHING`, operator, scheduleURI, stamp)
	return err
}
func (s *Store) CalendarMirrorsDue(ctx context.Context, stamp string, limit int) ([]CalendarMirror, error) {
	rows, err := s.db.Reader().QueryContext(ctx, `SELECT operator_did,schedule_uri,next_check_at,event_cid FROM calendar_mirrors WHERE next_check_at<=? ORDER BY next_check_at,operator_did,schedule_uri LIMIT ?`, stamp, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []CalendarMirror{}
	for rows.Next() {
		var value CalendarMirror
		if err := rows.Scan(&value.OperatorDID, &value.ScheduleURI, &value.NextCheckAt, &value.EventCID); err != nil {
			return nil, err
		}
		result = append(result, value)
	}
	return result, rows.Err()
}
func (s *Store) CompleteCalendarMirror(ctx context.Context, operator, scheduleURI, next, cid string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE calendar_mirrors SET next_check_at=?,event_cid=? WHERE operator_did=? AND schedule_uri=?`, next, cid, operator, scheduleURI)
	return err
}

// Wake mirrors only after the authoritative schedule mutation has completed.
func (s *Store) WakeCalendarMirrors(ctx context.Context, scheduleURI, stamp string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE calendar_mirrors SET next_check_at=? WHERE schedule_uri=?`, stamp, scheduleURI)
	return err
}

func (s *Store) CalendarMirrorsForSchedule(ctx context.Context, scheduleURI string, limit int) ([]CalendarMirror, error) {
	rows, err := s.db.Reader().QueryContext(ctx, `SELECT operator_did,schedule_uri,next_check_at,event_cid FROM calendar_mirrors WHERE schedule_uri=? ORDER BY operator_did LIMIT ?`, scheduleURI, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []CalendarMirror{}
	for rows.Next() {
		var value CalendarMirror
		if err := rows.Scan(&value.OperatorDID, &value.ScheduleURI, &value.NextCheckAt, &value.EventCID); err != nil {
			return nil, err
		}
		result = append(result, value)
	}
	return result, rows.Err()
}

func (s *Store) CalendarMirrorsForOperator(ctx context.Context, operator string) ([]CalendarMirror, error) {
	rows, err := s.db.Reader().QueryContext(ctx, `SELECT operator_did,schedule_uri,next_check_at,event_cid FROM calendar_mirrors WHERE operator_did=? ORDER BY schedule_uri`, operator)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []CalendarMirror{}
	for rows.Next() {
		var value CalendarMirror
		if err := rows.Scan(&value.OperatorDID, &value.ScheduleURI, &value.NextCheckAt, &value.EventCID); err != nil {
			return nil, err
		}
		result = append(result, value)
	}
	return result, rows.Err()
}
