/* My SOL: sample databases. mymusic is the database used across the grade 11
 * practice lessons (Bài 18 to 24), with the theloai table used for 5-table joins. */
(function (SOL) {
  'use strict';
  SOL.samples = {
    mymusic: {
      name: 'mymusic',
      title: 'mymusic',
      description: 'Composers, singers, genres, songs and recordings (5 tables)',
      sql: [
        'CREATE DATABASE mymusic CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;',
        'USE mymusic;',
        'CREATE TABLE nhacsi (idNhacsi INT NOT NULL AUTO_INCREMENT, tenNhacsi VARCHAR(255) DEFAULT \'\', PRIMARY KEY (idNhacsi));',
        'CREATE TABLE casi (idCasi INT NOT NULL AUTO_INCREMENT, tenCasi VARCHAR(255) DEFAULT \'\', PRIMARY KEY (idCasi));',
        'CREATE TABLE theloai (idTheloai INT NOT NULL AUTO_INCREMENT, tenTheloai VARCHAR(255) DEFAULT \'\', PRIMARY KEY (idTheloai));',
        'CREATE TABLE bannhac (idBannhac INT NOT NULL AUTO_INCREMENT, tenBannhac VARCHAR(255) DEFAULT \'\', idNhacsi INT DEFAULT 0, idTheloai INT DEFAULT 0, PRIMARY KEY (idBannhac), UNIQUE (tenBannhac, idNhacsi), FOREIGN KEY (idNhacsi) REFERENCES nhacsi(idNhacsi), FOREIGN KEY (idTheloai) REFERENCES theloai(idTheloai));',
        'CREATE TABLE banthuam (idBanthuam INT NOT NULL AUTO_INCREMENT, idBannhac INT, idCasi INT, PRIMARY KEY (idBanthuam), UNIQUE (idBannhac, idCasi), FOREIGN KEY (idBannhac) REFERENCES bannhac(idBannhac), FOREIGN KEY (idCasi) REFERENCES casi(idCasi));',
        'INSERT INTO nhacsi (idNhacsi, tenNhacsi) VALUES (1, \'Đỗ Nhuận\'), (2, \'Văn Cao\'), (3, \'Hoàng Việt\'), (4, \'Nguyễn Tài Tuệ\'), (5, \'Phú Quang\'), (6, \'Phan Nhân\'), (7, \'Phan Huỳnh Điểu\');',
        'INSERT INTO casi (idCasi, tenCasi) VALUES (1, \'Trần Khánh\'), (2, \'Lê Dung\'), (3, \'Tân Nhân\'), (4, \'Quốc Hương\'), (5, \'Doãn Tần\');',
        'INSERT INTO theloai (idTheloai, tenTheloai) VALUES (1, \'Nhạc cách mạng\'), (2, \'Nhạc trữ tình\');',
        'INSERT INTO bannhac (idBannhac, tenBannhac, idNhacsi, idTheloai) VALUES (1, \'Du kích sông Thao\', 1, 1), (2, \'Trường ca sông Lô\', 2, 1), (3, \'Tình ca\', 3, 2), (4, \'Xa khơi\', 4, 2), (5, \'Việt Nam quê hương tôi\', 1, 2), (6, \'Tiến về Hà Nội\', 2, 1), (7, \'Hà Nội niềm tin và hi vọng\', 6, 1), (8, \'Hành khúc ngày và đêm\', 7, 1);',
        'INSERT INTO banthuam (idBanthuam, idBannhac, idCasi) VALUES (1, 1, 5), (2, 2, 2), (3, 3, 1), (4, 4, 3), (5, 5, 4), (6, 6, 5), (7, 7, 4), (8, 8, 2), (9, 2, 1), (10, 6, 4);'
      ]
    }
  };
})(typeof window !== 'undefined' ? (window.SOL = window.SOL || {}) : (globalThis.SOL = globalThis.SOL || {}));
