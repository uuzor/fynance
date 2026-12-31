const PAGE = 'first: $first, after: $after';

const JOB_FIELDS = `
  id
  jobNumber
  title
  jobStatus
  jobType
  total
  invoicedTotal
  startAt
  endAt
  completedAt
  createdAt
  updatedAt
  client { id firstName lastName companyName }
  property { id address { street1 street2 city province postalCode country } }
  visits(first: 100) {
    edges {
      node {
        id
        startAt
        endAt
        visitStatus
        assignedUsers(first: 25) { edges { node { id name { full } } } }
      }
    }
  }
  lineItems(first: 100) {
    nodes {
      id
      name
      description
      quantity
      unitCost
      totalCost
      unitPrice
      totalPrice
      category
    }
  }
`;

const EXPENSE_FIELDS = `
  id
  title
  description
  date
  total
  createdAt
  updatedAt
  linkedJob { id }
`;

const TIMESHEET_FIELDS = `
  id
  startAt
  endAt
  finalDuration
  labourRate
  approved
  payable
  job { id }
  user { id name { full } }
`;

export const ACCOUNT_QUERY = `query Account { account { id name } }`;

export const JOBS_QUERY = `
  query Jobs($first: Int!, $after: String) {
    jobs(${PAGE}) {
      edges { node { ${JOB_FIELDS} } }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export const EXPENSES_QUERY = `
  query Expenses($first: Int!, $after: String) {
    expenses(${PAGE}) {
      edges { node { ${EXPENSE_FIELDS} } }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export const TIMESHEETS_QUERY = `
  query TimeSheetEntries($first: Int!, $after: String) {
    timeSheetEntries(${PAGE}) {
      edges { node { ${TIMESHEET_FIELDS} } }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

/** Field lists used by the probe endpoint to report what this app can read. */
export const PROBE_TYPES: Record<string, string[]> = {
  Job: ['id', 'jobNumber', 'title', 'jobStatus', 'jobType', 'total', 'invoicedTotal', 'startAt', 'endAt', 'completedAt', 'client', 'property', 'visits', 'lineItems'],
  LineItemInterface: ['id', 'name', 'description', 'quantity', 'unitCost', 'totalCost', 'unitPrice', 'totalPrice', 'category'],
  Client: ['id', 'firstName', 'lastName', 'companyName'],
  Property: ['id', 'address'],
  Address: ['street1', 'street2', 'city', 'province', 'postalCode', 'country'],
  Visit: ['id', 'startAt', 'endAt', 'visitStatus'],
  Expense: ['id', 'title', 'description', 'date', 'total', 'linkedJob'],
  TimeSheetEntry: ['id', 'startAt', 'endAt', 'finalDuration', 'labourRate', 'approved', 'payable', 'job', 'user'],
  User: ['id', 'name'],
};

export const PROBE_QUERY = `
  query Probe {
    __schema {
      types {
        name
        fields { name }
      }
    }
  }
`;
