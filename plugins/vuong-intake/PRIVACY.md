# Privacy

vuong-intake chạy hoàn toàn trên máy người dùng. Các script chỉ đọc file nguồn và ghi gói intake vào thư mục do project cấu hình; không script nào gọi model AI, API hay dịch vụ mạng nào, và không gửi ảnh đi đâu.
Kết nối mạng duy nhất là lúc cài một lần (`scripts/setup_env.py`) để tải PyMuPDF, openpyxl, python-pptx từ pypi.org, files.pythonhosted.org.
Venv nằm trong `~/.vuong-docread/env/` (dùng chung với `vuong-trans`), hoặc thư mục đặt bằng `VINTAKE_HOME`; khi sandbox không cho ghi thư mục đó thì nằm trong thư mục tạm của hệ thống. Ảnh WMF/EMF được đổi ra PNG bằng LibreOffice hoặc PowerPoint chạy trên chính máy này. Plugin không tự nhận diện mặt người. Ảnh người duyệt đánh dấu `pii` được liệt kê trong `pii_person.json`; gate FAIL nếu ảnh đó bị đánh dấu gửi cho model.
