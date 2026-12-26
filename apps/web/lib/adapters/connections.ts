import type { Connection } from '@/lib/data'
import type { ConnectionHealthDto } from '@/lib/api-types'
import { relativeLabel } from './common'

export function toConnection(row: ConnectionHealthDto): Connection {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    status: row.status,
    lastSync: row.lastSyncAt ? relativeLabel(row.lastSyncAt) : 'not connected',
    permission: row.permission,
    probes: row.probes,
  }
}
