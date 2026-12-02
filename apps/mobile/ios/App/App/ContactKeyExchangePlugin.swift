import CoreBluetooth
import Capacitor
import Foundation

/**
 Phone-to-phone encryption key exchange over CoreBluetooth.
 One device advertises (peripheral) with an ECDH offer payload; the other scans
 (central), connects, and swaps offers over GATT.
 */
@objc(ContactKeyExchangePlugin)
public class ContactKeyExchangePlugin: CAPPlugin, CAPBridgedPlugin,
    CBCentralManagerDelegate, CBPeripheralDelegate,
    CBPeripheralManagerDelegate {

    public let identifier = "ContactKeyExchangePlugin"
    public let jsName = "ContactKeyExchange"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startHost", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startJoin", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
    ]

    private let serviceUuid = CBUUID(string: "C2C0K001-0000-4000-8000-0000C2C00001")
    private let offerUuid = CBUUID(string: "C2C0K002-0000-4000-8000-0000C2C00002")
    private let replyUuid = CBUUID(string: "C2C0K003-0000-4000-8000-0000C2C00003")
    private let namePrefix = "C2C-KX"

    private var central: CBCentralManager?
    private var peripheralMgr: CBPeripheralManager?
    private var connectedPeripheral: CBPeripheral?
    private var offerChar: CBCharacteristic?
    private var replyChar: CBCharacteristic?
    private var localOfferChar: CBMutableCharacteristic?
    private var localReplyChar: CBMutableCharacteristic?

    private var myOfferJson: String = ""
    private var expectedPeerId: String?
    private var pendingCall: CAPPluginCall?
    private var mode: Mode = .idle
    private var timeoutWork: DispatchWorkItem?

    private enum Mode {
        case idle
        case hosting
        case joining
    }

    @objc func getStatus(_ call: CAPPluginCall) {
        let state = central?.state ?? CBManagerState.unknown
        let powered = state == .poweredOn || peripheralMgr?.state == .poweredOn
        call.resolve([
            "available": true,
            "poweredOn": powered,
            "platform": "ios",
        ])
    }

    @objc func startHost(_ call: CAPPluginCall) {
        guard let offer = call.getString("offerJson"), !offer.isEmpty else {
            call.reject("offerJson is required")
            return
        }
        stopInternal()
        myOfferJson = offer
        expectedPeerId = call.getString("peerUserId")
        pendingCall = call
        mode = .hosting
        scheduleTimeout(seconds: call.getDouble("timeoutMs").map { $0 / 1000.0 } ?? 45)
        if peripheralMgr == nil {
            peripheralMgr = CBPeripheralManager(delegate: self, queue: .main)
        } else if peripheralMgr?.state == .poweredOn {
            startAdvertising()
        }
    }

    @objc func startJoin(_ call: CAPPluginCall) {
        guard let offer = call.getString("offerJson"), !offer.isEmpty else {
            call.reject("offerJson is required")
            return
        }
        stopInternal()
        myOfferJson = offer
        expectedPeerId = call.getString("peerUserId")
        pendingCall = call
        mode = .joining
        scheduleTimeout(seconds: call.getDouble("timeoutMs").map { $0 / 1000.0 } ?? 45)
        if central == nil {
            central = CBCentralManager(delegate: self, queue: .main)
        } else if central?.state == .poweredOn {
            startScan()
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        stopInternal()
        call.resolve()
    }

    private func scheduleTimeout(seconds: Double) {
        timeoutWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.pendingCall != nil else { return }
            self.failPending("Bluetooth key exchange timed out")
        }
        timeoutWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
    }

    private func failPending(_ message: String) {
        pendingCall?.reject(message)
        pendingCall = nil
        stopInternal()
    }

    private func succeedPending(peerOfferJson: String) {
        timeoutWork?.cancel()
        timeoutWork = nil
        pendingCall?.resolve([
            "ok": true,
            "method": "bluetooth",
            "peerOfferJson": peerOfferJson,
        ])
        pendingCall = nil
        stopInternal()
    }

    private func stopInternal() {
        timeoutWork?.cancel()
        timeoutWork = nil
        central?.stopScan()
        if let connectedPeripheral, let central {
            central.cancelPeripheralConnection(connectedPeripheral)
        }
        peripheralMgr?.stopAdvertising()
        if let service = peripheralMgr?.services?.first {
            peripheralMgr?.remove(service)
        }
        connectedPeripheral = nil
        offerChar = nil
        replyChar = nil
        localOfferChar = nil
        localReplyChar = nil
        mode = .idle
    }

    // MARK: - Peripheral (host)

    public func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
        if peripheral.state == .poweredOn, mode == .hosting, pendingCall != nil {
            startAdvertising()
        } else if peripheral.state != .poweredOn, mode == .hosting, pendingCall != nil {
            failPending("Bluetooth is unavailable")
        }
    }

    private func startAdvertising() {
        guard let peripheralMgr else { return }
        let offer = CBMutableCharacteristic(
            type: offerUuid,
            properties: [.read, .notify],
            value: nil,
            permissions: [.readable]
        )
        let reply = CBMutableCharacteristic(
            type: replyUuid,
            properties: [.write, .writeWithoutResponse],
            value: nil,
            permissions: [.writeable]
        )
        localOfferChar = offer
        localReplyChar = reply
        let service = CBMutableService(type: serviceUuid, primary: true)
        service.characteristics = [offer, reply]
        peripheralMgr.removeAllServices()
        peripheralMgr.add(service)
    }

    public func peripheralManager(_ peripheral: CBPeripheralManager, didAdd service: CBService, error: Error?) {
        if let error {
            failPending(error.localizedDescription)
            return
        }
        let localName = "\(namePrefix)-\(String(myOfferJson.hashValue).suffix(4))"
        peripheral.startAdvertising([
            CBAdvertisementDataServiceUUIDsKey: [serviceUuid],
            CBAdvertisementDataLocalNameKey: localName,
        ])
        notifyListeners("hosting", data: ["advertising": true])
    }

    public func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveRead request: CBATTRequest) {
        if request.characteristic.uuid == offerUuid {
            let data = Data(myOfferJson.utf8)
            guard request.offset <= data.count else {
                peripheral.respond(to: request, withResult: .invalidOffset)
                return
            }
            request.value = data.subdata(in: request.offset..<data.count)
            peripheral.respond(to: request, withResult: .success)
        } else {
            peripheral.respond(to: request, withResult: .requestNotSupported)
        }
    }

    public func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveWrite requests: [CBATTRequest]) {
        for request in requests {
            if request.characteristic.uuid == replyUuid, let value = request.value,
               let peerJson = String(data: value, encoding: .utf8), !peerJson.isEmpty {
                peripheral.respond(to: request, withResult: .success)
                succeedPending(peerOfferJson: peerJson)
                return
            }
            peripheral.respond(to: request, withResult: .requestNotSupported)
        }
    }

    // MARK: - Central (join)

    public func centralManagerDidUpdateState(_ central: CBCentralManager) {
        if central.state == .poweredOn, mode == .joining, pendingCall != nil {
            startScan()
        } else if central.state != .poweredOn, mode == .joining, pendingCall != nil {
            failPending("Bluetooth is unavailable")
        }
    }

    private func startScan() {
        guard let central else { return }
        central.stopScan()
        central.scanForPeripherals(
            withServices: [serviceUuid],
            options: [CBCentralManagerScanOptionAllowDuplicatesKey: false]
        )
        notifyListeners("scanning", data: ["scanning": true])
    }

    public func centralManager(
        _ central: CBCentralManager,
        didDiscover peripheral: CBPeripheral,
        advertisementData: [String: Any],
        rssi RSSI: NSNumber
    ) {
        let localName = (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? peripheral.name ?? ""
        guard localName.contains(namePrefix) || advertisementData[CBAdvertisementDataServiceUUIDsKey] != nil else {
            return
        }
        central.stopScan()
        connectedPeripheral = peripheral
        peripheral.delegate = self
        central.connect(peripheral, options: nil)
    }

    public func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        peripheral.discoverServices([serviceUuid])
    }

    public func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        failPending(error?.localizedDescription ?? "Connection failed")
    }

    public func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        if let error {
            failPending(error.localizedDescription)
            return
        }
        guard let service = peripheral.services?.first(where: { $0.uuid == serviceUuid }) else {
            failPending("Key exchange service not found")
            return
        }
        peripheral.discoverCharacteristics([offerUuid, replyUuid], for: service)
    }

    public func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        if let error {
            failPending(error.localizedDescription)
            return
        }
        for characteristic in service.characteristics ?? [] {
            if characteristic.uuid == offerUuid { offerChar = characteristic }
            if characteristic.uuid == replyUuid { replyChar = characteristic }
        }
        guard let offerChar else {
            failPending("Offer characteristic missing")
            return
        }
        peripheral.readValue(for: offerChar)
    }

    public func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        if let error {
            failPending(error.localizedDescription)
            return
        }
        guard characteristic.uuid == offerUuid,
              let data = characteristic.value,
              let peerJson = String(data: data, encoding: .utf8),
              !peerJson.isEmpty else { return }

        if let replyChar {
            let payload = Data(myOfferJson.utf8)
            peripheral.writeValue(payload, for: replyChar, type: .withResponse)
        }
        succeedPending(peerOfferJson: peerJson)
    }

    public func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
        if let error {
            // Offer already read — still succeed if we have peer JSON; write errors are soft
            notifyListeners("writeError", data: ["message": error.localizedDescription])
        }
    }
}
