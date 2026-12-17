/**
 * Staff must be assigned to the location's Zone.
 * Admin and Manager can access all Zones for read-only operations.
 */
export async function canAccessLocation(db, user, locationId) {
  if (!user?.id) return false;
  if (String(user.role).toLowerCase() !== 'staff') return true;

  const result = await db.query(
    `SELECT 1
       FROM warehouse_locations wl
       JOIN user_zones uz
         ON uz.zone_id = wl.zone_id
        AND uz.user_id = $1
      WHERE wl.id = $2
      LIMIT 1`,
    [user.id, locationId]
  );
  return result.rowCount > 0;
}

export async function requireAssignedLocation(db, user, locationId) {
  const allowed = await canAccessLocation(db, user, locationId);
  if (!allowed) {
    const error = new Error('คุณไม่มีสิทธิ์ใช้งาน Zone นี้ หรือยังไม่ได้รับมอบหมาย Zone');
    error.statusCode = 403;
    throw error;
  }
  return true;
}

export function staffZoneSql(user, locationAlias = 'wl', firstParam = 1) {
  if (String(user?.role).toLowerCase() !== 'staff') return { sql: '', values: [] };
  return {
    sql: ` AND EXISTS (
      SELECT 1 FROM user_zones uz
      WHERE uz.user_id = $${firstParam}
        AND uz.zone_id = ${locationAlias}.zone_id
    )`,
    values: [user.id],
  };
}
