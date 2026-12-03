<p align="center"><img src=".claude-plugin/icon.png" alt="vuong-trans logo" width="120"></p>

<p align="center">
  Made by <b>Vuong Pham</b> · <a href="https://github.com/vuongwork">@vuongwork</a><br>
</p>

# vuong-trans

Dịch tài liệu PowerPoint `.pptx`, Excel `.xlsx`, Word `.docx`, PDF và văn bản thường `.txt` / `.md` / `.csv` qua lại giữa tiếng Nhật, tiếng Việt và tiếng Anh (mọi chiều) mà vẫn giữ nguyên layout: text trong slide, ô bảng, shape, comment, tên sheet, đoạn văn / header / text box của Word, và cả chữ nằm trong ảnh (OCR + vẽ đè; pptx, xlsx, docx). File định dạng cũ `.ppt` / `.doc` / `.xls` được chuyển sang định dạng mới trước khi dịch. Định dạng khác: dừng và báo cần lưu sang định dạng nào.

## Cài đặt
```
/plugin marketplace add vuongwork/vuong-plugins
/plugin install vuong-trans@vuong-plugins
```
Hoặc cài một lệnh từ shell (cần Claude Code v2.1.292 trở lên): `claude plugin install vuong-trans --marketplace vuongwork/vuong-plugins`.
Cập nhật: `/plugin marketplace update vuong-plugins`.

## Cách dùng
Nói với Claude: "dịch file này sang tiếng Việt", "translate this deck to English", "convert file này sang tiếng Nhật", "dịch file pdf"… Skill `vuong-trans` tự kích hoạt.

Quy trình: trích chuỗi (khử trùng, lấy lại bản dịch cũ của cùng dự án từ bộ nhớ dịch) → dựng glossary + bảng tên riêng → subagent dịch song song → ghi ngược vào file → báo các khung bị tràn chữ để bạn chọn thu nhỏ chữ hay nới khung → render và kiểm tra. Output nằm ở thư mục `VN/`, `EN/` hoặc `JP/` cạnh file gốc.

Cuối mỗi lần dịch, Claude báo cáo bằng `scripts/runlog.py report`: thời gian từng bước và tổng, token của từng subagent (chi phí), số ký tự gửi model so với số lấy lại từ bộ nhớ dịch, số ảnh (tổng / trùng / giao agent), và số mục LEFT / REVIEW / OVER còn lại. Chi phí quy ra USD chỉ khi bạn cung cấp đơn giá (`--usd-per-mtok`).

## Yêu cầu
Viết để chạy trên Linux, macOS và Windows. **Mới kiểm thử trên Windows** (pptx, xlsx, pdf, overlay ảnh); Linux/macOS và bước OCR chưa kiểm thử, nếu gặp lỗi xin báo ở [Issues](https://github.com/vuongwork/vuong-plugins/issues).
- Python 3 với `python-pptx`, `lxml`, `Pillow`, `fontTools` (pptx/xlsx/docx; txt/md/csv không cần thêm gì). Bước chống tràn chữ chỉ cần những thư viện này: nó dàn trang từ font, không cần chương trình nào khác.
- PDF: `scripts/setup_env.py pdf` tạo venv riêng và cài PyMuPDF từ pypi.org. Venv nằm ở `~/.vuong-docread/env/` (đổi bằng `DOCREAD_HOME`), dùng chung với các plugin khác cùng đọc tài liệu; venv vuong-trans tạo trước đây ở `~/.vuong-trans/env/` vẫn được dùng, không phải tải lại.
- File `.ppt` / `.doc` / `.xls` (tự dò mỗi lần chạy): Microsoft PowerPoint / Word / Excel (Windows, macOS) trước, không có thì LibreOffice (bố cục có thể lệch nhẹ — Claude sẽ báo). Đổi thứ tự bằng `VTRANS_CONVERTER` (ví dụ `libreoffice,office`, hoặc `none` = không tự chuyển). Không có chương trình nào thì Claude báo bạn tự lưu sang `.pptx` / `.docx` / `.xlsx`. Đường chuyển bằng Office trên Windows/macOS chưa được kiểm thử.
- Bộ render (tuỳ chọn, tự dò mỗi lần chạy): Microsoft PowerPoint (Windows/macOS) hoặc LibreOffice. Có thì bước chống tràn xác nhận lại trên bản render thật; không có thì vẫn chạy và báo "chưa xác nhận bằng render". Cắt ảnh WMF/EMF thì bắt buộc cần một trong hai. Đổi thứ tự ưu tiên bằng biến `VTRANS_RENDERER` (ví dụ `libreoffice,powerpoint`, hoặc `none`). Đọc PDF bằng poppler (`pdftotext`/`pdftoppm`) nếu có, không có thì dùng PyMuPDF.
- Bộ render qua PowerPoint chưa được kiểm thử (máy phát triển là Linux); nếu lỗi, đặt `VTRANS_RENDERER=libreoffice` và báo ở Issues.
- Font: Noto Sans + DejaVu Sans; Noto Sans CJK JP khi dịch sang tiếng Nhật. Thiếu thì dùng font hệ điều hành (Segoe UI / Arial, Yu Gothic / Meiryo, Hiragino), hoặc đặt `VTRANS_FONT_DIR` trỏ tới thư mục chứa font.
- OCR ảnh (tự dò mỗi lần chạy, đều chạy trên máy): OCR có sẵn của Windows (cần gói ngôn ngữ Nhật/Việt trong Settings) hoặc macOS 13+, hoặc Tesseract kèm dữ liệu `jpn`/`vie`/`eng` (Linux: `sudo apt install tesseract-ocr tesseract-ocr-jpn tesseract-ocr-vie`; macOS: `brew install tesseract tesseract-lang`; Windows: bộ cài Tesseract của UB Mannheim). Không có cái nào thì `scripts/setup_env.py ocr` tạo venv riêng với EasyOCR (khoảng 1 GB, tải từ pypi.org, download.pytorch.org, github.com). Kiểm tra: `python3 scripts/_shared/ocr_engines.py ja,en`. Kết quả OCR được lưu theo nội dung ảnh ở `~/.vuong-docread/cache/ocr/`: ảnh đã OCR một lần (ở bất kỳ dự án hay plugin nào) không phải OCR lại; tắt bằng `DOCREAD_CACHE=off`. OCR của Windows và macOS chưa được kiểm thử (máy phát triển là Linux).

## Bộ nhớ dịch
Mỗi dự án có bộ nhớ dịch riêng ở `~/.vuong-trans/projects/<dự án>/` (đổi bằng `VTRANS_DATA`). Bản sau của cùng tài liệu chỉ phải dịch phần mới (đo thực tế: giảm 84–98% ký tự gửi model; 89% với deck mẫu (version sau) sau khi bỏ chữ template trên master). Chỉ dùng lại nguyên câu, trong cùng dự án; nhãn ngắn (≤ 4 ký tự) và chuỗi đã có hơn một nghĩa vẫn được dịch lại theo ngữ cảnh, kèm bản dịch cũ làm gợi ý.

## Kiểm thử
`python3 -m unittest discover -s tests` (dữ liệu tự sinh, không dùng tài liệu thật).

## Giới hạn
Chữ trong ảnh sau khi dịch không còn chỉnh sửa được. Trang PDF chỉ được vẽ đè, không dựng lại layout.
