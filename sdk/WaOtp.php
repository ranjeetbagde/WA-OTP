<?php
// WA-OTP by Ranjeet Bagde — PHP/Laravel SDK (single file, no dependencies)
class WaOtp {
    public function __construct(private string $baseUrl, private string $apiKey) {}
    public function sendOtp(string $phone, ?string $email = null): array {
        return $this->post('/api/v1/send-otp', array_filter(['phone' => $phone, 'email' => $email]));
    }
    public function verifyOtp(string $phone, string $otp): array {
        return $this->post('/api/v1/verify-otp', ['phone' => $phone, 'otp' => $otp]);
    }
    private function post(string $path, array $data): array {
        $ch = curl_init(rtrim($this->baseUrl, '/') . $path);
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_POST => true,
            CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'X-Api-Key: ' . $this->apiKey],
            CURLOPT_POSTFIELDS => json_encode($data), CURLOPT_TIMEOUT => 30]);
        $body = curl_exec($ch); $code = curl_getinfo($ch, CURLINFO_HTTP_CODE); curl_close($ch);
        return ['status' => $code, 'body' => json_decode($body, true)];
    }
}
// Laravel: app(WaOtp::class) via service provider binding with env WAOTP_URL / WAOTP_KEY.
