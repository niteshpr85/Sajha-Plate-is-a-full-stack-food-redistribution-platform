from getpass import getpass
import mysql.connector

try:
    connection = mysql.connector.connect(
        host="127.0.0.1",
        port=3306,
        user="root",
        password=getpass("Workbench ka MySQL password: "),
        database="sajha_plate",
    )

    cursor = connection.cursor()
    cursor.execute("SHOW TABLES")

    print("MySQL connection successful!")
    print("Tables:", [row[0] for row in cursor.fetchall()])

    cursor.close()
    connection.close()

except mysql.connector.Error as error:
    print("Connection failed:", error)