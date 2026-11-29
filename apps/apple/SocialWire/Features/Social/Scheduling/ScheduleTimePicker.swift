import SwiftUI

/// Date and time picker constrained to quarter hours, with Social Wire's approximate-time notice.
struct ScheduleTimePicker: View {
    @Binding var date: Date

    var body: some View {
        Section {
            DatePicker("Publish At", selection: $date, in: SkejScheduleTime.nextSlot()..., displayedComponents: [.date, .hourAndMinute])
                .onChange(of: date) { _, value in
                    let snapped = SkejScheduleTime.snapped(value)
                    if snapped != value { date = snapped }
                }
        } footer: {
            Text("Choose :00, :15, :30, or :45. Publishing times are approximate; posts may publish after the selected time.")
        }
    }
}
