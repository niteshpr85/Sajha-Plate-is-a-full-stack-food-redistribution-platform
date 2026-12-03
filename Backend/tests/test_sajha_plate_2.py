import os
import sqlite3
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path


TEST_ROOT = tempfile.mkdtemp(prefix="sajha-plate-tests-")
DATABASE = os.path.join(TEST_ROOT, "app.db")
os.environ["DATABASE_PATH"] = DATABASE
os.environ["ADMIN_EMAIL"] = "admin@sajha-test.invalid"
os.environ["ADMIN_PASSWORD"] = "test-admin-password"

import app as backend
from services.demand_prediction import forecast_monthly_need


def millis_after(hours):
    return int((datetime.now() + timedelta(hours=hours)).timestamp() * 1000)


class SajhaPlateWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.admin = backend.app.test_client()
        login = self.admin.post(
            "/api/login",
            json={"email": "admin@sajha-test.invalid", "password": "test-admin-password"},
        )
        self.assertEqual(login.status_code, 200, login.get_json())

    def register_and_verify(self, role, email):
        client = backend.app.test_client()
        registration = client.post(
            "/api/register",
            json={
                "role": role,
                "name": f"Test {role}",
                "organization": "Test community",
                "email": email,
                "phone": "+91-9000000000",
                "area": "Gomti Nagar",
                "password": "test-password-123",
            },
        )
        self.assertEqual(registration.status_code, 201, registration.get_json())
        overview = self.admin.get("/api/admin/overview").get_json()
        self.assertTrue(overview["ok"], overview)
        users = overview["users"]
        user = next(row for row in users if row["email"] == email)
        verification = self.admin.patch(
            f"/api/admin/users/{user['id']}/status",
            json={"status": "verified", "note": "Test account"},
        )
        self.assertEqual(verification.status_code, 200, verification.get_json())
        login = client.post(
            "/api/login",
            json={"email": email, "password": "test-password-123"},
        )
        self.assertEqual(login.status_code, 200, login.get_json())
        return client, user

    def test_manual_approval_volunteer_pickup_and_recorded_history(self):
        donor, donor_user = self.register_and_verify("donor", "donor@sajha-test.invalid")
        ngo, ngo_user = self.register_and_verify("ngo", "ngo@sajha-test.invalid")
        volunteer, volunteer_user = self.register_and_verify("volunteer", "volunteer@sajha-test.invalid")

        offer_response = donor.post(
            "/api/offers",
            json={
                "title": "Community meal trays",
                "category": "Cooked meal",
                "quantity": 12,
                "unit": "kg",
                "servings": 40,
                "readyAt": millis_after(0),
                "pickupDeadline": millis_after(6),
                "area": "Gomti Nagar",
                "address": "Test community hall",
                "storage": "Keep covered",
                "allergens": "None declared",
                "lat": 26.85,
                "lng": 81.0,
            },
        )
        self.assertEqual(offer_response.status_code, 201, offer_response.get_json())
        offers = donor.get("/api/offers").get_json()["offers"]
        offer = next(row for row in offers if row["donorId"] == donor_user["id"])

        need_response = ngo.post(
            "/api/needs",
            json={
                "category": "Cooked meal",
                "minQty": 10,
                "maxQty": 20,
                "unit": "kg",
                "neededBy": millis_after(8),
                "area": "Gomti Nagar",
                "notes": "Shelter meal service",
            },
        )
        self.assertEqual(need_response.status_code, 201, need_response.get_json())
        prediction = ngo.get("/api/needs/predictions").get_json()
        self.assertTrue(prediction["historyAvailable"])
        self.assertEqual(prediction["predictions"][0]["category"], "Cooked meal")

        recommendations = donor.get(f"/api/offers/{offer['id']}/recommendations").get_json()
        self.assertTrue(recommendations["recommendations"])
        self.assertEqual(recommendations["recommendations"][0]["ngoId"], ngo_user["id"])

        request_response = ngo.post(
            "/api/requests",
            json={"offerId": offer["id"], "message": "We can collect this afternoon."},
        )
        self.assertEqual(request_response.status_code, 201, request_response.get_json())
        request_row = donor.get("/api/requests").get_json()["requests"][0]
        self.assertEqual(request_row["status"], "pending")
        self.assertFalse(ngo.get("/api/requests").get_json()["requests"][0]["pickupCode"])
        ngo_offer = next(
            row for row in ngo.get("/api/offers").get_json()["offers"]
            if row["id"] == offer["id"]
        )
        self.assertEqual(ngo_offer["address"], "")
        self.assertEqual(ngo_offer["donorPhone"], "")
        self.assertEqual(volunteer.get("/api/volunteer/tasks").get_json()["tasks"], [])

        approved = donor.patch(f"/api/requests/{request_row['id']}/approve")
        self.assertEqual(approved.status_code, 200, approved.get_json())
        pickup_code = approved.get_json()["pickupCode"]
        self.assertFalse(ngo.get("/api/requests").get_json()["requests"][0]["pickupCode"])
        ngo_offer_after_approval = next(
            row for row in ngo.get("/api/offers").get_json()["offers"]
            if row["id"] == offer["id"]
        )
        self.assertEqual(ngo_offer_after_approval["address"], "Test community hall")
        self.assertTrue(ngo_offer_after_approval["donorPhone"])
        available_task = volunteer.get("/api/volunteer/tasks").get_json()["tasks"][0]
        self.assertFalse(available_task["pickupCode"])
        self.assertFalse(available_task["offerAddress"])

        assignment = volunteer.patch(f"/api/requests/{request_row['id']}/assign-volunteer")
        self.assertEqual(assignment.status_code, 200, assignment.get_json())
        assigned_task = volunteer.get("/api/volunteer/tasks").get_json()["tasks"][0]
        self.assertTrue(assigned_task["assignedToMe"])
        self.assertEqual(assigned_task["pickupCode"], pickup_code)
        self.assertEqual(assigned_task["offerAddress"], "Test community hall")

        before_ready = volunteer.patch(
            f"/api/requests/{request_row['id']}/volunteer-pickup",
            json={"code": pickup_code},
        )
        self.assertEqual(before_ready.status_code, 409)
        ready = donor.patch(f"/api/requests/{request_row['id']}/ready")
        self.assertEqual(ready.status_code, 200, ready.get_json())
        wrong_code = volunteer.patch(
            f"/api/requests/{request_row['id']}/volunteer-pickup",
            json={"code": "WRONG"},
        )
        self.assertEqual(wrong_code.status_code, 400)
        collected = volunteer.patch(
            f"/api/requests/{request_row['id']}/volunteer-pickup",
            json={"code": pickup_code},
        )
        self.assertEqual(collected.status_code, 200, collected.get_json())

        handover = ngo.patch(
            f"/api/requests/{request_row['id']}/handover",
            json={
                "code": pickup_code,
                "qty": 11,
                "unit": "kg",
                "notes": "Collected at the main gate",
                "greeting": "Thank you for sharing.",
            },
        )
        self.assertEqual(handover.status_code, 200, handover.get_json())
        completion = donor.patch(f"/api/requests/{request_row['id']}/complete")
        self.assertEqual(completion.status_code, 200, completion.get_json())

        history = volunteer.get(f"/api/requests/{request_row['id']}/events").get_json()["events"]
        self.assertEqual(
            [event["status"] for event in history],
            ["pending", "approved", "volunteer_assigned", "ready_for_pickup", "picked_up", "handover", "completed"],
        )
        self.assertTrue(donor.get("/api/notifications").get_json()["notifications"])
        self.assertEqual(len(backend.app.test_client().get("/api/records").get_json()["records"]), 1)
        report = self.admin.get("/api/admin/report.csv")
        self.assertEqual(report.status_code, 200)
        self.assertIn(b"record_id,completed_at", report.data)
        self.assertEqual(volunteer_user["role"], "volunteer")


class LegacySchemaMigrationTests(unittest.TestCase):
    def test_migration_preserves_accounts_addresses_and_removes_old_role_status_checks(self):
        legacy_path = os.path.join(TEST_ROOT, "legacy.db")
        connection = sqlite3.connect(legacy_path)
        connection.executescript(
            """
            CREATE TABLE users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                role TEXT NOT NULL CHECK (role IN ('donor', 'ngo', 'admin')),
                name TEXT NOT NULL,
                organization TEXT NOT NULL,
                email TEXT NOT NULL COLLATE NOCASE UNIQUE,
                phone TEXT NOT NULL,
                area TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'rejected')),
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE food_offers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                donor_id INTEGER NOT NULL REFERENCES users(id),
                title TEXT NOT NULL,
                category TEXT NOT NULL,
                quantity REAL NOT NULL,
                unit TEXT NOT NULL,
                servings INTEGER DEFAULT 0,
                ready_at TEXT NOT NULL,
                pickup_deadline TEXT NOT NULL,
                area TEXT NOT NULL,
                exact_address TEXT NOT NULL,
                storage TEXT,
                allergens TEXT,
                photo_path TEXT,
                status TEXT NOT NULL DEFAULT 'available',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE food_needs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ngo_id INTEGER NOT NULL,
                category TEXT NOT NULL,
                min_quantity REAL NOT NULL,
                max_quantity REAL NOT NULL,
                unit TEXT NOT NULL,
                needed_by TEXT,
                area TEXT NOT NULL,
                notes TEXT,
                status TEXT NOT NULL DEFAULT 'open',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE pickup_requests (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                offer_id INTEGER NOT NULL REFERENCES food_offers(id),
                ngo_id INTEGER NOT NULL REFERENCES users(id),
                status TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'approved', 'handover', 'completed', 'declined', 'cancelled')),
                message TEXT,
                pickup_code TEXT,
                actual_quantity REAL,
                actual_unit TEXT,
                handover_notes TEXT,
                proof_photo_path TEXT,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            INSERT INTO users (role, name, organization, email, phone, area, password_hash, status)
                VALUES ('donor', 'Legacy Donor', 'Legacy Kitchen', 'legacy@test.invalid', '9000000000', 'Gomti Nagar', 'hash', 'verified');
            INSERT INTO users (role, name, organization, email, phone, area, password_hash, status)
                VALUES ('ngo', 'Legacy NGO', 'Legacy Shelter', 'legacy-ngo@test.invalid', '9000000001', 'Gomti Nagar', 'hash', 'verified');
            INSERT INTO food_offers
                (donor_id, title, category, quantity, unit, ready_at, pickup_deadline, area, exact_address)
                VALUES (1, 'Legacy food', 'Cooked meal', 4, 'kg', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 'Gomti Nagar', 'Old address');
            INSERT INTO pickup_requests (offer_id, ngo_id, status, actual_quantity) VALUES (1, 2, 'pending', 3);
            """
        )
        connection.commit()
        connection.close()

        previous_path = os.environ["DATABASE_PATH"]
        try:
            os.environ["DATABASE_PATH"] = legacy_path
            backend.ensure_sqlite_schema()
        finally:
            os.environ["DATABASE_PATH"] = previous_path

        migrated = sqlite3.connect(legacy_path)
        donor = migrated.execute("SELECT role, email FROM users WHERE id = 1").fetchone()
        offer = migrated.execute("SELECT address FROM food_offers WHERE id = 1").fetchone()
        request_row = migrated.execute(
            "SELECT actual_qty, actual_quantity FROM pickup_requests WHERE id = 1"
        ).fetchone()
        migrated.execute(
            """
            INSERT INTO users (role, name, organization, email, phone, area, password_hash, status)
            VALUES ('volunteer', 'New Volunteer', 'Community', 'new-volunteer@test.invalid', '9000000002', 'Gomti Nagar', 'hash', 'pending')
            """
        )
        migrated.execute("UPDATE pickup_requests SET status = 'volunteer_assigned' WHERE id = 1")
        foreign_key_issues = migrated.execute("PRAGMA foreign_key_check").fetchall()
        migrated.close()

        self.assertEqual(donor, ("donor", "legacy@test.invalid"))
        self.assertEqual(offer, ("Old address",))
        self.assertEqual(request_row, (3.0, 3.0))
        self.assertEqual(foreign_key_issues, [])


class DemandForecastTests(unittest.TestCase):
    def test_linear_forecast_uses_only_recorded_months_and_marks_missing_history(self):
        now = datetime(2026, 1, 20).astimezone()
        history = [
            {"category": "Cooked meal", "unit": "kg", "max_quantity": 4, "created_at": "2025-11-05"},
            {"category": "Cooked meal", "unit": "kg", "max_quantity": 8, "created_at": "2025-12-05"},
            {"category": "Cooked meal", "unit": "kg", "max_quantity": 12, "created_at": "2026-01-05"},
        ]
        forecast = forecast_monthly_need(history, now=now)
        self.assertTrue(forecast["historyAvailable"])
        self.assertEqual(forecast["forecastMonth"], "2026-02")
        self.assertEqual(forecast["predictions"][0]["method"], "Linear regression on recorded monthly NGO needs")
        self.assertGreater(forecast["predictions"][0]["estimatedQuantity"], 12)

        empty = forecast_monthly_need([], now=now)
        self.assertFalse(empty["historyAvailable"])
        self.assertEqual(empty["predictions"], [])


if __name__ == "__main__":
    unittest.main()
