'use client';

import "./diy-table.css";

export default function DiyTable() {
  return (
    <div className="diy-scope">
      <div className="table-root table-root--primary" data-slot="table">
        <div className="table__scroll-container" data-slot="table-scroll-container">
          <table className="table__content min-w-[600px]" aria-label="Team members" data-slot="table-content">
            <thead className="table__header" data-slot="table-header">
              <tr>
                <th className="table__column" data-slot="table-column">Name</th>
                <th className="table__column" data-slot="table-column">Role</th>
                <th className="table__column" data-slot="table-column">Status</th>
                <th className="table__column" data-slot="table-column">Email</th>
              </tr>
            </thead>
            <tbody className="table__body" data-slot="table-body">
              <tr className="table__row" data-slot="table-row">
                <td className="table__cell" data-slot="table-cell">Kate Moore</td>
                <td className="table__cell" data-slot="table-cell">CEO</td>
                <td className="table__cell" data-slot="table-cell">Active</td>
                <td className="table__cell" data-slot="table-cell">kate@acme.com</td>
              </tr>
              <tr className="table__row" data-slot="table-row">
                <td className="table__cell" data-slot="table-cell">John Smith</td>
                <td className="table__cell" data-slot="table-cell">CTO</td>
                <td className="table__cell" data-slot="table-cell">Active</td>
                <td className="table__cell" data-slot="table-cell">john@acme.com</td>
              </tr>
              <tr className="table__row" data-slot="table-row">
                <td className="table__cell" data-slot="table-cell">Sara Johnson</td>
                <td className="table__cell" data-slot="table-cell">CMO</td>
                <td className="table__cell" data-slot="table-cell">On Leave</td>
                <td className="table__cell" data-slot="table-cell">sara@acme.com</td>
              </tr>
              <tr className="table__row" data-slot="table-row">
                <td className="table__cell" data-slot="table-cell">Michael Brown</td>
                <td className="table__cell" data-slot="table-cell">CFO</td>
                <td className="table__cell" data-slot="table-cell">Active</td>
                <td className="table__cell" data-slot="table-cell">michael@acme.com</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
