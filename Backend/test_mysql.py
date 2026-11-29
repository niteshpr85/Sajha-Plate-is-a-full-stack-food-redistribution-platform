import sqlite3
from pathlib import Path

db_path = Path(__file__).resolve().with_name("sajha_plate.db")

try:
    connection = sqlite3.connect(db_path)
    cursor = connection.cursor()
    cursor.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    print("SQLite connection successful!")
    print("Tables:", [row[0] for row in cursor.fetchall()])
    cursor.close()
    connection.close()
except sqlite3.Error as error:
    print("Connection failed:", error)