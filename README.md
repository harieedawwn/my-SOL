# My SOL

Ứng dụng thực hành MySQL theo kiểu HeidiSQL cho phần Cơ sở dữ liệu, Tin học 11 (Định hướng Tin học ứng dụng, Kết nối tri thức). Giao diện tiếng Anh như HeidiSQL, nền sáng, chạy trên máy tính, máy tính bảng và điện thoại (cầm dọc).

## Cách mở

- Máy tính: giải nén, bấm đúp `index.html`. Không cần cài gì, không cần mạng.
- Điện thoại: mở bản trên web (link trong tin nhắn), cầm dọc. Lần đầu mở, góc màn hình hỏi có muốn Full screen không.
- Dữ liệu được lưu trong trình duyệt đang dùng. File > Reset My SOL để xoá sạch.
- Mở 2 tab cùng lúc: tab cũ không ghi đè tab mới, mà hỏi "Load newer work" hay "Keep this tab".
- Dữ liệu lưu bị hỏng: app mở bản sao của lần trước (khoá `mysol.v1.backup`), bản hỏng được giữ lại ở `mysol.v1.broken`.

## Logo

Một chồng 3 đĩa dữ liệu (biểu tượng database quen thuộc), vẽ khối 3D bằng mặt phẳng tô màu, nằm giữa nền xanh. Mỗi lần chạy câu lệnh thành công, chồng đĩa nảy lên một chút. File gốc: `assets/icons/favicon.svg`.

## Có gì bên trong

| Khu vực | Bài | Làm được gì |
|---|---|---|
| Session manager | 17 | Bấm Open để "kết nối" như HeidiSQL |
| Cây CSDL bên trái | 17-19 | Tạo/xoá CSDL và bảng, Load sample mymusic, F5 |
| Tab Table | 18-20 | Cột (Name, Datatype, Length, Unsigned, Allow NULL, Default/AUTO_INCREMENT), PRIMARY/UNIQUE/KEY (cả UNIQUE nhiều cột), Foreign keys (NO ACTION mặc định), CREATE code, Save |
| Tab Data | 21-22 | Insert (phím Ins), sửa ô (nháy đúp/Enter), xoá nhiều dòng (Ctrl+Delete + xác nhận), bấm tiêu đề cột để sắp xếp, Filter/Quick filter (LIKE '%...%'), cột khoá ngoài chọn bằng danh sách "id: tên" |
| Tab Query | 14, 21, 23 | Tô màu cú pháp, gợi ý cột sau dấu chấm, F9 / Ctrl+F9, nhiều lệnh cách nhau bằng `;`, mẫu câu lệnh theo bài (nút Examples) |
| SQL log | 19-22 | In câu lệnh MySQL ứng với mỗi thao tác chuột |
| Tools > Export | 24 | Xuất cả CSDL hoặc từng bảng ra 1 file .sql (Drop, Create, Delete + insert); nạp lại bằng Ctrl+O, F9, F5 |
| File > Load SQL file | 24 | Nạp được file xuất từ HeidiSQL, phpMyAdmin (XAMPP) và mysqldump/Workbench |

Lỗi dùng đúng mã và câu chữ của MySQL (1064, 1146, 1054, 1062, 1451, 1452...) kèm giải thích dễ hiểu, có nhắc các lỗi hay gặp: quên nháy quanh chữ, gõ FORM thay FROM, thiếu dấu phẩy hoặc AND, ORDER thiếu BY. Những phần ngoài chương trình (GROUP BY, LEFT JOIN, truy vấn lồng...) báo lỗi 1235 "not supported in My SOL". GRANT/REVOKE chỉ kiểm tra cú pháp và báo mô phỏng.

## Cấu trúc thư mục (để sửa)

```
index.html            khung cửa sổ
css/tokens.css        màu, font, cỡ chữ, khoảng cách: đổi giao diện ở đây
css/base.css          nút, ô nhập, checkbox
css/layout.css        bố cục cửa sổ, chế độ điện thoại
css/components.css    cây, lưới dữ liệu, trình soạn SQL, thiết kế bảng
css/overlays.css      menu, hộp thoại, thông báo, màn hình xoay
css/theme.css         lớp giao diện thân thiện: thẻ trắng, bo góc, animation, cỡ điện thoại
js/engine/            bộ máy SQL tự viết (không cần mạng)
  lexer.js parser.js  đọc câu lệnh
  catalog.js          CSDL, bảng, kiểm tra khoá chính/UNIQUE/khoá ngoài
  query.js dml.js ddl.js   SELECT / INSERT UPDATE DELETE / CREATE ALTER DROP
  errors.js           thông báo lỗi và lời giải thích
  sqlgen.js           SHOW CREATE TABLE và file .sql khi Export
js/data/samples.js    CSDL mẫu mymusic
js/ui/                từng phần giao diện, mỗi file một việc
assets/fonts/         Inter, JetBrains Mono (chạy offline)
tests/run-tests.js    kiểm tra bộ máy SQL: node tests/run-tests.js
tests/ui-e2e.mjs      kiểm tra giao diện bằng Chrome (Playwright)
tests/fixtures/       file .sql mẫu từ HeidiSQL, phpMyAdmin, mysqldump
```

Muốn thêm câu mẫu: sửa `EXAMPLES` trong `js/ui/querytab.js`. Muốn đổi dữ liệu mẫu: sửa `js/data/samples.js`.
