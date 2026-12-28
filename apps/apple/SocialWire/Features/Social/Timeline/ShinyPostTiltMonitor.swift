import Foundation
import Observation

#if os(iOS)
import CoreMotion
#endif

/// Shared, reference-counted device-motion monitor that powers gyro-driven
/// holographic foil on visible shiny posts without waking sensors unnecessarily.
@MainActor
@Observable
final class ShinyPostTiltMonitor {
    static let shared = ShinyPostTiltMonitor()

    private(set) var sample = ShinyTiltSample.resting
    private(set) var isUsingLiveGyro = false

    @ObservationIgnored private var subscriberCount = 0
    @ObservationIgnored private var baselineRoll: Double?
    @ObservationIgnored private var baselinePitch: Double?

    #if os(iOS)
    @ObservationIgnored private let motionManager = CMMotionManager()
    @ObservationIgnored private let motionQueue: OperationQueue = {
        let queue = OperationQueue()
        queue.name = "com.samclemente.the-social-wire.shiny-gyro"
        queue.qualityOfService = .userInteractive
        queue.maxConcurrentOperationCount = 1
        return queue
    }()
    #endif

    init() {}

    var activeSubscriberCount: Int {
        subscriberCount
    }

    func beginObserving() {
        subscriberCount += 1
        guard subscriberCount == 1 else { return }
        baselineRoll = nil
        baselinePitch = nil
        startSensorIfAvailable()
    }

    func endObserving() {
        guard subscriberCount > 0 else { return }
        subscriberCount -= 1
        guard subscriberCount == 0 else { return }
        stopSensor()
    }

    func ingest(roll: Double, pitch: Double) {
        if baselineRoll == nil || baselinePitch == nil {
            baselineRoll = roll
            baselinePitch = pitch
        }
        let target = ShinyTiltSample.normalized(
            roll: roll,
            pitch: pitch,
            baselineRoll: baselineRoll ?? roll,
            baselinePitch: baselinePitch ?? pitch
        )
        sample = ShinyTiltSample.smoothed(previous: sample, target: target)
    }

    private func startSensorIfAvailable() {
        #if os(iOS)
        guard motionManager.isDeviceMotionAvailable else {
            isUsingLiveGyro = false
            return
        }
        motionManager.deviceMotionUpdateInterval = 1.0 / 45.0
        isUsingLiveGyro = true
        motionManager.startDeviceMotionUpdates(to: motionQueue) { [weak self] motion, _ in
            guard let motion else { return }
            let roll = motion.attitude.roll
            let pitch = motion.attitude.pitch
            Task { @MainActor [weak self] in
                self?.ingest(roll: roll, pitch: pitch)
            }
        }
        #else
        isUsingLiveGyro = false
        #endif
    }

    private func stopSensor() {
        #if os(iOS)
        if motionManager.isDeviceMotionActive {
            motionManager.stopDeviceMotionUpdates()
        }
        #endif
        isUsingLiveGyro = false
        baselineRoll = nil
        baselinePitch = nil
        sample = .resting
    }
}
