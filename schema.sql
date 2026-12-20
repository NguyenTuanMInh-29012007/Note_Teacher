CREATE DATABASE IF NOT EXISTS note_teacher
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE note_teacher;

CREATE TABLE IF NOT EXISTS students (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  grade VARCHAR(50) DEFAULT '',
  phone VARCHAR(30) DEFAULT '',
  parent_name VARCHAR(100) DEFAULT '',
  parent_phone VARCHAR(30) DEFAULT '',
  address VARCHAR(255) DEFAULT '',
  note TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS classes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  student_id INT NULL,
  student VARCHAR(100) DEFAULT '',
  subject VARCHAR(100) DEFAULT '',
  fee INT DEFAULT 0,
  color VARCHAR(20) DEFAULT '#0D9488',
  address VARCHAR(255) DEFAULT '',
  note TEXT,
  CONSTRAINT fk_classes_student
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS schedules (
  id INT AUTO_INCREMENT PRIMARY KEY,
  class_id INT NOT NULL,
  day_of_week TINYINT NOT NULL,
  start_time VARCHAR(5) NOT NULL,
  end_time VARCHAR(5) NOT NULL,
  INDEX idx_schedules_class (class_id),
  CONSTRAINT fk_schedules_class
    FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sessions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  class_id INT NOT NULL,
  date VARCHAR(10) NOT NULL,
  start_time VARCHAR(5) NOT NULL,
  end_time VARCHAR(5) NOT NULL,
  status ENUM('scheduled', 'done', 'makeup', 'absent') NOT NULL DEFAULT 'done',
  note TEXT,
  INDEX idx_sessions_class_date (class_id, date),
  INDEX idx_sessions_date (date),
  CONSTRAINT fk_sessions_class
    FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS notifications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  class_id INT NULL,
  title VARCHAR(255) NOT NULL,
  message TEXT NOT NULL,
  type VARCHAR(30) DEFAULT 'info',
  is_read TINYINT(1) DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_notifications_class
    FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payments (
  class_id INT NOT NULL,
  month VARCHAR(7) NOT NULL,
  is_paid TINYINT(1) DEFAULT 0,
  paid_at VARCHAR(30) DEFAULT '',
  PRIMARY KEY (class_id, month),
  CONSTRAINT fk_payments_class
    FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS quizzes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  class_id INT NOT NULL,
  subject VARCHAR(80) DEFAULT 'Chung',
  title VARCHAR(200) NOT NULL,
  mode VARCHAR(20) DEFAULT 'exam',
  target_date VARCHAR(10) DEFAULT '',
  time_limit_min INT DEFAULT 45,
  source_name VARCHAR(255) DEFAULT '',
  source_text LONGTEXT,
  quiz_json LONGTEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_quizzes_class (class_id),
  CONSTRAINT fk_quizzes_class
    FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS quiz_attempts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  quiz_id INT NOT NULL,
  class_id INT NOT NULL,
  subject VARCHAR(80) DEFAULT 'Chung',
  player_name VARCHAR(100) DEFAULT 'Học sinh',
  quiz_title VARCHAR(200) NOT NULL,
  mode VARCHAR(20) DEFAULT 'exam',
  xp INT DEFAULT 0,
  correct_count INT DEFAULT 0,
  total_count INT DEFAULT 0,
  score_text VARCHAR(60) DEFAULT '',
  duration_sec INT DEFAULT 0,
  analysis_json LONGTEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_attempts_class (class_id),
  CONSTRAINT fk_attempts_quiz
    FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE,
  CONSTRAINT fk_attempts_class
    FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS materials (
  id INT AUTO_INCREMENT PRIMARY KEY,
  class_id INT NOT NULL,
  subject VARCHAR(80) DEFAULT 'Chung',
  title VARCHAR(200) NOT NULL,
  file_name VARCHAR(255) DEFAULT '',
  mime_type VARCHAR(100) DEFAULT '',
  file_size INT DEFAULT 0,
  extracted_text LONGTEXT,
  file_b64 LONGTEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_materials_class (class_id),
  CONSTRAINT fk_materials_class
    FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
