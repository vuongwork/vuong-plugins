# Privacy

vuong-intake chạy hoàn toàn trên máy người dùng. Các script chỉ đọc file nguồn và ghi gói intake vào thư mục do project cấu hình; không script nào gọi model AI, API hay dịch vụ mạng nào, và không gửi ảnh đi đâu.
Kết nối mạng duy nhất là lúc cài một lần (`scripts/setup_env.py`, thêm `--face` nếu cần) để tải openpyxl, PyMuPDF và tuỳ chọn OpenCV từ pypi.org, files.pythonhosted.org.
Venv nằm trong thư mục tạm của hệ thống (hoặc thư mục đặt bằng `VINTAKE_HOME`). Ảnh nhận ra mặt người được liệt kê trong `pii_person.json` để người xử lý; gate FAIL nếu ảnh đó bị đánh dấu gửi cho model.
