# Phương pháp thiết kế DB, dùng chung cho mọi dự án

- Dùng cho: hệ thống nghiệp vụ dùng DB quan hệ (PostgreSQL, MySQL, SQL Server, Oracle…). Không dùng cho kho dữ liệu phân tích hay NoSQL.
- File này không chứa thông tin của dự án nào. Mỗi dự án có một file "áp dụng" riêng, theo mẫu ở mục 7.
- Ví dụ xuyên suốt: một cửa hàng online, khách đặt hàng và hệ thống trừ kho.

## 1. Toàn cảnh

```
 0. Chuẩn bị ─► 1. Yêu cầu ─► 2. Quy ước DB ─► 3. Mô hình nghiệp vụ ─► 4. Bảng, cột, khóa
                                                                              │
 8. Rà, chốt ◄─ 7. Chạy thử ◄─ 6. Index, khối lượng ◄─ 5. Quy tắc, ghi đồng thời
      │              │
      │              └── sai ở đâu thì quay lại đúng bước đó
      ▼
 Sau khi chốt: mọi thay đổi đi qua migration
```

| Mức trong giáo trình  | Trả lời câu hỏi                                          | Bước ở đây |
| ------------------------ | ------------------------------------------------------------ | --------------- |
| Thu thập yêu cầu      | Hệ thống phải làm gì, với dữ liệu nào               | 0, 1            |
| Khái niệm              | Nghiệp vụ có những "thứ" gì, liên quan nhau thế nào | 3               |
| Logic                    | Mỗi thứ thành bảng, cột, khóa nào                     | 4, 5            |
| Vật lý                 | Lưu thế nào cho nhanh và bền                            | 6               |
| Triển khai, tinh chỉnh | Có chạy đúng và đủ nhanh không                       | 7, 8            |

Bước 2 (quy ước) và phần ghi đồng thời ở bước 5 là phần thêm vào khung giáo trình: nhiều người cùng thiết kế thì cần quy ước, còn hệ thống có tiền hoặc kho hay sai ở chỗ nhiều người cùng ghi.

**Bốn nguyên tắc**

1. Mỗi bước có một file kết quả. Người phụ trách duyệt xong mới sang bước sau.
2. Mỗi bảng, mỗi cột phải chỉ ra được yêu cầu cần nó. Không chỉ ra được thì bỏ.
3. Chưa biết thì ghi "Chưa chốt" kèm người trả lời. Không đoán rồi thiết kế tiếp.
4. Không kết luận từ một góc nhìn. Trước khi nói "thừa", "thiếu", "đủ", "đúng", "sai" thì xét đủ các góc ở dưới.

### Trước khi kết luận: xét đủ các góc

| Góc nhìn | Câu hỏi |
|---|---|
| Điều đã chốt | Quyết định, câu trả lời của khách nói gì? |
| Tài liệu yêu cầu | SRS của **mọi** module nói gì, không chỉ module đang làm? |
| Màn hình | Mockup có không? Không có là do mockup vẽ thiếu, hay do không cần? |
| Dữ liệu thật | File Excel, biểu mẫu, báo cáo, dữ liệu hệ thống cũ có không? |
| Nơi khác dùng chung | Module khác, báo cáo, hệ thống kết nối có đọc nó không? |
| Hiểu biết sẵn có | Kiến thức nghiệp vụ, kinh nghiệm dự án tương tự, điều đã biết từ các bước trước có thấy kết luận này lạ không? |

- **Tìm bằng chứng ngược trước:** muốn nói "thừa" thì đi tìm chỗ đang dùng; muốn nói "đủ" thì đi tìm chỗ còn thiếu.
- **Tìm bằng nhiều từ:** tên cột, tên tiếng Việt, tiếng Anh, từ đồng nghĩa. Một từ không ra thì chưa phải là không có.
- **Hiểu biết sẵn có dùng để nghi ngờ và tìm tiếp, không thay cho nguồn.** Thấy lạ thì tra lại. Tra xong vẫn không có nguồn thì ghi là giả định.
- **Các góc trái nhau** thì nêu ra và theo thứ tự ưu tiên nguồn ở bước 0, không âm thầm chọn một bên.
- **Góc nào chưa xem được** thì nói rõ, và chỉ kết luận trong phạm vi đã xem: "chưa thấy ai dùng trong A, B; chưa xem C".

*Ví dụ:* cột "nhãn hiệu" của sản phẩm không có trên màn nào. Chỉ nhìn mockup thì kết luận "thừa, bỏ". Xem thêm SRS thì thấy yêu cầu lọc sản phẩm theo nhãn hiệu, và báo cáo thưởng cần loại vài nhãn hiệu. Kết luận đúng: giữ cột, báo mockup thiếu bộ lọc.

## 2. Các bước

### Bước 0. Chuẩn bị

- **Làm:** chốt phạm vi, loại DB, danh sách tài liệu nguồn. Hai nguồn trái nhau thì theo nguồn nào. Ai quyết nghiệp vụ, ai quyết kỹ thuật.
- **Kết quả:** một trang "Phạm vi và nguồn".
- **Xong khi:** mọi người biết tài liệu nào đúng nhất và hỏi ai khi thiếu.

### Bước 1. Yêu cầu

- **Đọc đủ nguồn trước:** tài liệu yêu cầu (SRS), và file Excel, biểu mẫu khách đang dùng thật. Biểu mẫu thật thường có những cột không ai nhắc tới trong tài liệu.
- **Làm:** liệt kê bốn thứ: chức năng, dữ liệu mỗi chức năng đọc và ghi, màn hình và báo cáo chính, khối lượng (số dòng, số người dùng cùng lúc, thời gian lưu).
- **Kết quả:** bảng *chức năng – đọc gì – ghi gì – nguồn – đã chốt / chưa*.
- **Xong khi:** chức năng nào cũng có nguồn. Phần chưa chốt để riêng, chưa thiết kế.
- **Ví dụ:** *Đặt hàng – đọc sản phẩm, tồn – ghi đơn, dòng đơn, giữ hàng – yêu cầu số 5 – đã chốt*.

### Bước 2. Quy ước DB (DB Convention)

- **Làm:** mục 3.
- **Kết quả:** một file quy ước, áp dụng cho mọi bảng.
- **Xong khi:** các team dùng chung DB đều đồng ý. Phải xong trước bước 4, vì đổi tên bảng về sau rất tốn công.

### Bước 3. Mô hình nghiệp vụ

- **Làm:**
  - Tìm các "thứ" cần lưu và quan hệ giữa chúng: một – một, một – nhiều, nhiều – nhiều.
  - Xếp mỗi thứ vào một loại (bảng dưới). Loại quyết định được sửa, xóa thế nào.
  - Thứ nào có vòng đời thì liệt kê từng lần chuyển trạng thái, gồm cả hủy, từ chối, sửa giữa chừng.
- **Kết quả:** danh sách thực thể có loại; sơ đồ quan hệ; bảng trạng thái *từ – sang – ai làm – điều kiện*.
- **Xong khi:** người làm nghiệp vụ đọc và xác nhận đúng. Trạng thái nào cũng có đường vào và đường ra, trừ trạng thái đầu và cuối.
- **Ví dụ:** một khách có nhiều đơn; một đơn có nhiều sản phẩm và ngược lại, nên cần "dòng đơn" ở giữa. Đơn: *chờ xác nhận → đã xác nhận → đã giao*, hoặc *→ đã hủy*.

| Loại dữ liệu | Ví dụ                  | Sửa                                     | Xóa                             |
| --------------- | ------------------------ | ---------------------------------------- | -------------------------------- |
| Danh mục       | Sản phẩm, khách hàng | Được                                  | Đánh dấu ngừng dùng         |
| Giao dịch      | Đơn hàng              | Theo luật trạng thái                  | Không xóa, chuyển sang "hủy" |
| Sổ             | Sổ kho, sổ tiền       | Không. Sai thì ghi dòng đảo         | Không                           |
| Số dư         | Tồn hiện tại          | Chỉ hệ thống, cùng lúc với ghi sổ | Không                           |
| Cấu hình      | Giá, lãi suất         | Thêm bản mới có ngày hiệu lực     | Không                           |
| Log             | Lịch sử thao tác      | Không                                   | Khi hết hạn lưu               |

### Bước 4. Bảng, cột, khóa

- **Làm:**
  - Chuyển thực thể thành bảng; quan hệ nhiều – nhiều thành bảng ở giữa.
  - Chọn khóa chính, khóa ngoại, và mã nghiệp vụ không được trùng.
  - Chuẩn hóa tới 3NF: mỗi thông tin lưu một nơi. Cố ý lưu trùng thì ghi lý do và cách giữ cho khớp.
  - Giá trị có thể đổi về sau thì chép vào giao dịch lúc phát sinh.
  - Với mỗi bảng, hỏi "không có thì chức năng nào hỏng". Từ đó giữ, gộp, bỏ, hoặc hoãn.
- **Kết quả:** danh sách bảng kèm lý do; ERD; danh sách cột.
- **Xong khi:** chức năng nào ở bước 1 cũng có chỗ lưu, và cột nào cũng có chỗ ghi, chỗ đọc.
- **Ví dụ:** dòng đơn lưu giá lúc đặt. Hôm sau sản phẩm tăng giá thì đơn cũ không đổi.

### Bước 5. Quy tắc và ghi đồng thời

- **Làm:** với mỗi quy tắc nghiệp vụ, quyết định DB chặn hay code kiểm. **Sai là mất tiền, lệch kho hoặc lộ dữ liệu thì DB phải chặn.** Sau đó trả lời năm câu:
  1. Hai người cùng ghi một dữ liệu thì sao?
  2. Một yêu cầu gửi lại hai lần thì sao?
  3. Đang ghi mà lỗi giữa chừng thì những gì phải hủy cùng nhau?
  4. Ai được xem, sửa dòng dữ liệu nào?
  5. Dữ liệu từ hệ thống ngoài: bên nào là gốc, khớp bằng mã nào?
- **Kết quả:** bảng *quy tắc – nơi chặn – cách chặn*; câu trả lời cho năm câu trên.
- **Xong khi:** quy tắc nào cũng có đúng một nơi chịu trách nhiệm.
- **Ví dụ:** tồn 10, hai khách cùng mua 8. Trừ tồn bằng một câu lệnh có điều kiện "còn đủ mới trừ", nên người thứ hai bị từ chối.

### Bước 6. Index và khối lượng

- **Làm:** liệt kê truy vấn của các màn hình, báo cáo chính. Mỗi index phải phục vụ một truy vấn có thật. Ước số dòng sau 3–5 năm. Quyết thời gian lưu và cách dọn dữ liệu cũ.
- **Kết quả:** bảng *truy vấn – lọc theo gì – index*; bảng khối lượng.
- **Xong khi:** truy vấn chính nào cũng có index phù hợp; bảng lớn nào cũng có cách dọn.
- **Lưu ý:** chưa đo thấy chậm thì chưa lưu trùng dữ liệu, chưa chia nhỏ bảng. Sửa truy vấn và index trước.
- **Ví dụ:** màn "đơn của tôi" lọc theo khách, mới nhất trước → index (khách, ngày đặt).

### Bước 7. Chạy thử

- **Làm:** bốn mức trong mục 4: cấu trúc, nghiệp vụ, tải, đối chiếu.
- **Kết quả:** kịch bản, kết quả đúng tính trước bằng tay, kết quả thực tế; bảng đối chiếu của mức D.
- **Xong khi:** bốn mức đều đạt. Sai thì quay lại bước gây ra lỗi, không vá ở bước 7.

### Bước 8. Rà và chốt

- **Làm:** người không tham gia thiết kế rà theo checklist. Công cụ kiểm tên và quy ước. Người phụ trách duyệt.
- **Kết quả:** ERD, danh sách bảng cột, file quy ước cùng một phiên bản.
- **Xong khi:** không còn lỗi bắt buộc nào; mục "Chưa chốt" nào còn lại đều có người trả lời và hạn.
- **Sau khi chốt:** mọi thay đổi là một migration có người duyệt. Không sửa tay trên DB.

## 3. Cách làm DB Convention

| # | Việc                                                                             | Xong khi                                        |
| - | --------------------------------------------------------------------------------- | ----------------------------------------------- |
| 1 | Gom quy tắc đang có: của công ty, của team, của hệ thống phải kết nối | Đủ 6 nhóm ở bảng dưới                    |
| 2 | Quyết từng quy tắc: chọn gì, vì sao, một ví dụ                           | Không còn hai quy tắc trái nhau             |
| 3 | Áp thử vào 5–10 bảng thật, có cả bảng khó                               | Không cần ngoại lệ; cần thì sửa quy tắc |
| 4 | Các team dùng chung DB xác nhận                                               | Không còn điểm khác nhau chưa quyết      |
| 5 | Đưa vào công cụ kiểm tự động                                             | Đặt tên sai thì công cụ báo              |

| Nhóm               | Phải quyết                                                                        |
| ------------------- | ----------------------------------------------------------------------------------- |
| Tạo bảng          | Khi nào tạo bảng mới, khi nào chỉ thêm cột                                  |
| Chia schema         | Dữ liệu chung để đâu, module nào được ghi vào đâu                      |
| Đặt tên          | Ngôn ngữ, số ít hay số nhiều, tiền tố, độ dài, danh sách từ viết tắt |
| Kiểu dữ liệu     | Khóa, tiền, số lượng, ngày giờ và múi giờ, trạng thái                   |
| Cột chung và xóa | Ai tạo, lúc nào; xóa thật hay đánh dấu                                      |
| Ràng buộc         | Khóa ngoại, chống trùng, tên ràng buộc và index                             |

## 4. Cách chạy thử

Làm trên DB tạm, đúng loại và phiên bản sẽ dùng thật. Mức A, B chưa đạt thì chưa làm mức C, D. C và D làm trước hay sau đều được.

| Mức           | Câu hỏi                                                   | Cách làm                                                                                             | Đạt khi                                                          |
| -------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| A. Cấu trúc  | Tạo được không, có chặn dữ liệu sai không         | Tạo toàn bộ bảng trên DB trống, cố ghi dữ liệu sai                                            | Tạo không lỗi; dữ liệu sai bị chặn                          |
| B. Nghiệp vụ | Kết quả có đúng không                                 | Chạy từng luồng bằng dữ liệu giống thật, gồm cả ca hủy, sửa, gửi trùng                   | Số cuối bằng số tính tay                                      |
| C. Tải        | Có đủ nhanh, có sai khi nhiều người cùng ghi không | Sinh dữ liệu bằng khối lượng 3–5 năm; nhiều người cùng ghi một chỗ; đo truy vấn chính | Đạt mốc tốc độ dự án đặt ra; không sai số; không treo |
| D. Đối chiếu | Có thiếu chỗ lưu nào không | So từng trường, nút, báo cáo, phiếu in với cột trong DB; nạp dữ liệu mẫu rồi dựng lại màn hình | Không còn mục "DB thiếu"; mục "Chưa chốt" nào cũng có người trả lời |

Mốc tốc độ lấy từ yêu cầu của dự án. Chưa có thì ghi "đề xuất" và xin xác nhận.

### Mức D làm thế nào

Mức A, B, C chỉ cho biết phần đã thiết kế chạy đúng. Mức D tìm phần **còn thiếu**.

1. **Đối chiếu:** lấy từng trường, nút, báo cáo, phiếu in trên mockup, SRS, biểu mẫu của khách, tìm cột tương ứng trong DB. Nút thì ghi rõ bấm vào sẽ đọc, ghi bảng nào. Mỗi mục có đúng một kết luận:

   | Kết luận | Nghĩa là | Làm gì tiếp |
   |---|---|---|
   | Đạt | DB có chỗ lưu, hoặc tính ra được | Không |
   | DB thiếu | Có căn cứ mà DB chưa có chỗ lưu | Sửa DB |
   | Mockup lệch | Mockup khác điều đã chốt | Báo người làm mockup |
   | Chưa chốt | Chưa có căn cứ để quyết | Hỏi khách, ghi người trả lời |
   | Không cần lưu | Chữ cố định, trạng thái tạm trên màn | Không |
   | Ngoài phạm vi | Thuộc module hoặc hệ thống khác | Không |

2. **Dựng lại màn hình:** nạp dữ liệu mẫu của mockup vào DB tạm, viết truy vấn cho từng màn, so từng dòng với mockup.
3. **Chỉ sửa DB khi có căn cứ:** quyết định đã chốt, SRS hoặc lời khách. Thứ chỉ có trên mockup thì không thêm vào DB. Sửa xong thì chạy lại mức A, B, và mức C nếu phần sửa ảnh hưởng tới ghi đồng thời hoặc tốc độ.

*Ví dụ:* màn nhập kho có ô "Lý do nhập", SRS cũng yêu cầu, DB chưa có cột → "DB thiếu", thêm cột. Mockup có ô "Điểm thưởng" mà không tài liệu nào nhắc → "Chưa chốt", hỏi khách.

Chưa có mockup thì đối chiếu với SRS và biểu mẫu trước, có mockup thì làm nốt.

## 5. Làm sao biết thiết kế đúng

| Câu hỏi                  | Bằng chứng                                  | Ai kiểm                                                |
| -------------------------- | --------------------------------------------- | ------------------------------------------------------- |
| Đủ chưa?                | Bảng chức năng → bảng, cột; mức D: bảng đối chiếu | Người làm nghiệp vụ                                |
| Có thừa không?          | Lý do của từng bảng; cột không ai dùng sau khi đã xét đủ các góc ở mục 1 | Người rà kỹ thuật                                  |
| Đúng nghiệp vụ không? | Mức B: số chạy ra bằng số tính tay      | Người làm nghiệp vụ                                |
| Đúng kỹ thuật không?  | Checklist không còn lỗi bắt buộc         | Người rà kỹ thuật, không phải người thiết kế |
| Chạy nổi không?         | Kết quả mức C                              | Backend                                                 |

**Người không chuyên DB tự rà bằng 5 câu:**

1. Chọn 3 chức năng bất kỳ: lưu ở bảng nào?
2. Chọn 3 bảng bất kỳ: bỏ đi thì chức năng nào hỏng?
3. Kể một ca khó: từng bước, dữ liệu nằm ở đâu?
4. Chỗ nào ghi "Chưa chốt"? Ai trả lời, bao giờ?
5. Người khác ngoài người thiết kế đã rà chưa?

## 6. Làm gọn theo quy mô

| Quy mô                                  | Cách làm                                                                                                    |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Nhỏ: dưới khoảng 15 bảng, một team | Gộp bước 0–1 và 3–4 thành hai file. Chạy thử mức A, B, D                                               |
| Vừa: khoảng 15–60 bảng               | Làm đủ các bước                                                                                         |
| Lớn: trên 60 bảng hoặc nhiều team   | Bước 0–2 làm một lần cho cả hệ thống. Bước 3–8 làm từng module, module dùng chung làm trước |

Số bảng là mốc ước chừng theo kinh nghiệm, không phải tiêu chuẩn. Có tiền hoặc kho thì **không bỏ bước 5 và mức C**, dù dự án nhỏ.

## 7. Mẫu file áp dụng cho một dự án

```
# Áp dụng phương pháp thiết kế DB: <tên dự án>
1. Phạm vi, loại DB, thứ tự ưu tiên nguồn
2. Ai duyệt nghiệp vụ, ai duyệt kỹ thuật, ai rà
3. Quy mô → làm đủ hay làm gọn (mục 6)
4. Module và thứ tự làm
5. Bảng theo dõi: bước – file kết quả – trạng thái – người duyệt – ngày
6. Điểm làm khác phương pháp chung và lý do
```

## 8. Nguồn

Mới xem qua phần tóm tắt kết quả tìm kiếm, chưa đọc hết từng tài liệu.

- Các giai đoạn (yêu cầu, khái niệm, logic, vật lý, triển khai và tinh chỉnh): slide Đại học Purdue theo sách Elmasri & Navathe, https://www.cs.purdue.edu/homes/bb/cs448_Spring2014/lecture-files/pdf/ch12-Practical%20Database%20Design%20Methodology%20and%20Use%20of%20UML%20Diagrams.pdf; slide Đại học Halle, https://users.informatik.uni-halle.de/~brass/dd24/print/c4_phase.pdf
- Chuẩn hóa trước, đo rồi mới lưu trùng: IBM, https://www.ibm.com/docs/en/SSEPEK_13.0.0/intro/src/tpc/db2z_normalizationtoavoidredundancy.html; Cornell, https://cvw.cac.cornell.edu/RelationalDBs/design-create/denormalization
- PostgreSQL không tự tạo index cho cột khóa ngoại: https://www.postgresql.org/docs/current/ddl-constraints.html
- Quy ước, loại dữ liệu, ghi đồng thời, bốn mức chạy thử, 5 câu tự rà: kinh nghiệm thực hành, không trích từ một tiêu chuẩn.
