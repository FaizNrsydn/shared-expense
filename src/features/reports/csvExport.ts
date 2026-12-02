import type { MonthlyReportData } from '@/types/domain';
import { formatJakartaDateTime } from '@/utils/date';
import { parseSafeBigIntAmount } from '@/utils/finance';

const FORMULA_INJECTION_PREFIX_REGEX = /^[\t\r\n ]*[=+\-@\t\r]/;

/**
 * Neutralizes spreadsheet formula injection (OWASP CSV Injection) on text cells
 * by prefixing a single quote when a cell starts with `=`, `+`, `-`, `@`, tab, or CR,
 * then RFC-4180 quotes the cell safely.
 */
export function formatCsvTextCell(
  value: string | null | undefined,
): string {
  if (value === null || value === undefined) {
    return '""';
  }

  const normalized = value.replace(/\r\n|\r|\n/g, ' ');
  const neutralized = FORMULA_INJECTION_PREFIX_REGEX.test(normalized)
    ? `'${normalized}`
    : normalized;

  const escaped = neutralized.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function formatCsvNumberCell(value: number | null | undefined): string {
  if (value === null || value === undefined) {
    return '""';
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    return '""';
  }
  return String(value);
}

function formatCsvSafeIntegerCell(value: number, fieldName: string): string {
  const safe = parseSafeBigIntAmount(value, fieldName);
  return String(safe);
}

function buildCsvRow(cells: readonly string[]): string {
  return cells.join(',');
}

/**
 * Builds a complete UTF-8 CSV report string for the selected monthly report,
 * protecting all text fields against CSV formula injection while keeping dates,
 * category names, and IDR numeric amounts accurate and spreadsheet-readable.
 */
export function buildMonthlyReportCsv(
  report: MonthlyReportData,
  workspaceName: string,
): string {
  const lines: string[] = [];

  lines.push(
    buildCsvRow([
      formatCsvTextCell('Laporan Keuangan Bulanan Shared Expense'),
      formatCsvTextCell(workspaceName),
    ]),
  );
  lines.push(
    buildCsvRow([
      formatCsvTextCell('Periode'),
      formatCsvTextCell(report.overview.yearMonth),
    ]),
  );
  lines.push(
    buildCsvRow([
      formatCsvTextCell('Zona Waktu'),
      formatCsvTextCell('Asia/Jakarta (WIB)'),
    ]),
  );
  lines.push('');

  // 1. Overview
  lines.push(buildCsvRow([formatCsvTextCell('RINGKASAN PENGELUARAN BULANAN')]));
  lines.push(
    buildCsvRow([
      formatCsvTextCell('Metrik'),
      formatCsvTextCell('Nilai'),
    ]),
  );
  lines.push(
    buildCsvRow([
      formatCsvTextCell('Total Pengeluaran Bulan Ini (IDR)'),
      formatCsvSafeIntegerCell(report.overview.totalExpense, 'totalExpense'),
    ]),
  );
  lines.push(
    buildCsvRow([
      formatCsvTextCell('Jumlah Transaksi Bulan Ini'),
      formatCsvNumberCell(report.overview.transactionCount),
    ]),
  );
  lines.push(
    buildCsvRow([
      formatCsvTextCell('Total Pengeluaran Bulan Sebelumnya (IDR)'),
      formatCsvSafeIntegerCell(
        report.overview.previousTotalExpense,
        'previousTotalExpense',
      ),
    ]),
  );
  lines.push(
    buildCsvRow([
      formatCsvTextCell('Perubahan Nominal vs Bulan Sebelumnya (IDR)'),
      formatCsvSafeIntegerCell(report.overview.amountChange, 'amountChange'),
    ]),
  );
  lines.push(
    buildCsvRow([
      formatCsvTextCell('Perubahan Persentase (%)'),
      report.overview.percentageChange === null
        ? formatCsvTextCell('N/A')
        : formatCsvNumberCell(report.overview.percentageChange),
    ]),
  );
  lines.push('');

  // 2. Category Breakdown
  lines.push(buildCsvRow([formatCsvTextCell('RINCIAN KATEGORI')]));
  lines.push(
    buildCsvRow([
      formatCsvTextCell('Kategori'),
      formatCsvTextCell('Jumlah Transaksi'),
      formatCsvTextCell('Total (IDR)'),
      formatCsvTextCell('Persentase (%)'),
    ]),
  );
  if (report.categories.length === 0) {
    lines.push(buildCsvRow([formatCsvTextCell('Tidak ada pengeluaran')]));
  } else {
    for (const cat of report.categories) {
      lines.push(
        buildCsvRow([
          formatCsvTextCell(cat.categoryName),
          formatCsvNumberCell(cat.transactionCount),
          formatCsvSafeIntegerCell(cat.totalAmount, 'category.totalAmount'),
          formatCsvNumberCell(cat.percentage),
        ]),
      );
    }
  }
  lines.push('');

  // 3. Member Spending
  lines.push(buildCsvRow([formatCsvTextCell('PENGELUARAN PER ANGGOTA')]));
  lines.push(
    buildCsvRow([
      formatCsvTextCell('Anggota'),
      formatCsvTextCell('Peran'),
      formatCsvTextCell('Transaksi Dibayar'),
      formatCsvTextCell('Total Dibayar (IDR)'),
      formatCsvTextCell('Total Bagian (IDR)'),
      formatCsvTextCell('Kontribusi (%)'),
    ]),
  );
  for (const member of report.members) {
    lines.push(
      buildCsvRow([
        formatCsvTextCell(member.displayName),
        formatCsvTextCell(member.role),
        formatCsvNumberCell(member.paidCount),
        formatCsvSafeIntegerCell(member.totalPaid, 'member.totalPaid'),
        formatCsvSafeIntegerCell(member.totalShare, 'member.totalShare'),
        formatCsvNumberCell(member.contributionPercentage),
      ]),
    );
  }
  lines.push('');

  // 4. Monthly Expense Trend
  lines.push(buildCsvRow([formatCsvTextCell('TREN PENGELUARAN BULANAN')]));
  lines.push(
    buildCsvRow([
      formatCsvTextCell('Bulan'),
      formatCsvTextCell('Jumlah Transaksi'),
      formatCsvTextCell('Total Pengeluaran (IDR)'),
      formatCsvTextCell('Perubahan Nominal (IDR)'),
    ]),
  );
  for (const point of report.trend) {
    lines.push(
      buildCsvRow([
        formatCsvTextCell(point.yearMonth),
        formatCsvNumberCell(point.transactionCount),
        formatCsvSafeIntegerCell(point.totalExpense, 'trend.totalExpense'),
        point.amountChangeFromPrev === null
          ? formatCsvTextCell('N/A')
          : formatCsvSafeIntegerCell(
              point.amountChangeFromPrev,
              'trend.amountChangeFromPrev',
            ),
      ]),
    );
  }
  lines.push('');

  // 5. Monthly Settlement Summary & History (separate from expenses)
  lines.push(
    buildCsvRow([
      formatCsvTextCell('SETTLEMENT & RIWAYAT (TERPISAH DARI EXPENSE)'),
    ]),
  );
  lines.push(
    buildCsvRow([
      formatCsvTextCell('Aktivitas Settlement Bulan Ini — Total Aktif (IDR)'),
      formatCsvSafeIntegerCell(
        report.settlementSummary.activeTotal,
        'settlementSummary.activeTotal',
      ),
      formatCsvTextCell('Jumlah Aktif Bulan Ini'),
      formatCsvNumberCell(report.settlementSummary.activeCount),
    ]),
  );
  lines.push(
    buildCsvRow([
      formatCsvTextCell('Aktivitas Settlement Bulan Ini — Total Reversed (IDR)'),
      formatCsvSafeIntegerCell(
        report.settlementSummary.reversedTotal,
        'settlementSummary.reversedTotal',
      ),
      formatCsvTextCell('Jumlah Reversed Bulan Ini'),
      formatCsvNumberCell(report.settlementSummary.reversedCount),
    ]),
  );
  lines.push(
    buildCsvRow([
      formatCsvTextCell('Settlement Aktif Akhir Periode (IDR)'),
      formatCsvSafeIntegerCell(
        report.settlementSummary.periodEndActiveTotal,
        'settlementSummary.periodEndActiveTotal',
      ),
      formatCsvTextCell('Jumlah Settlement Aktif Akhir Periode'),
      formatCsvNumberCell(report.settlementSummary.periodEndActiveCount),
    ]),
  );
  lines.push(
    buildCsvRow([
      formatCsvTextCell('Tanggal Settlement (WIB)'),
      formatCsvTextCell('Pengirim'),
      formatCsvTextCell('Penerima'),
      formatCsvTextCell('Nominal (IDR)'),
      formatCsvTextCell('Status'),
      formatCsvTextCell('Catatan'),
      formatCsvTextCell('Alasan Reversal'),
      formatCsvTextCell('Tanggal Reversal (WIB)'),
    ]),
  );
  if (report.settlements.length === 0) {
    lines.push(buildCsvRow([formatCsvTextCell('Tidak ada aktivitas settlement pada bulan ini')]));
  } else {
    for (const s of report.settlements) {
      lines.push(
        buildCsvRow([
          formatCsvTextCell(formatJakartaDateTime(s.settledAt)),
          formatCsvTextCell(s.fromDisplayName),
          formatCsvTextCell(s.toDisplayName),
          formatCsvSafeIntegerCell(s.amount, 'settlement.amount'),
          formatCsvTextCell(s.status),
          formatCsvTextCell(s.note),
          formatCsvTextCell(s.reversalReason),
          formatCsvTextCell(
            s.reversedAt ? formatJakartaDateTime(s.reversedAt) : null,
          ),
        ]),
      );
    }
  }

  return `\uFEFF${lines.join('\r\n')}`;
}

export function downloadMonthlyReportCsv(
  report: MonthlyReportData,
  workspaceName: string,
): void {
  const csvContent = buildMonthlyReportCsv(report, workspaceName);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = `laporan-shared-expense-${report.overview.yearMonth}.csv`;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
