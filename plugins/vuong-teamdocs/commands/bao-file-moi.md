---
description: Soạn tin báo người giữ kho tài liệu khi có file mới hoặc file vừa sửa (biên bản họp, Q&A, file khách gửi)
argument-hint: "[link hoặc tên file]"
---

Người dùng muốn báo có tài liệu mới: `$ARGUMENTS`

Hỏi trong **một** tin nhắn những ý còn thiếu, đánh số để họ trả lời nhanh:

1. Link hoặc đường dẫn đầy đủ của file.
2. File mới hay file sửa; nếu sửa thì sửa chỗ nào (sheet, mục, câu số).
3. Nội dung chính, một dòng.
4. Khách đã chốt chưa: rồi, chưa, không rõ. Chốt qua chat hoặc nói miệng thì ai nói, ngày nào.

Rồi trả về đúng tin dưới đây trong một khối code để họ chép. Ý nào họ không biết thì ghi "không rõ", không tự đoán.

```
[Tài liệu mới]
File: 
Mới hay sửa: 
Nội dung chính: 
Khách đã chốt chưa: 
```

Nhắc họ gửi tin này cho người giữ kho tài liệu. Không tự gửi, không tự nhập file vào kho.
