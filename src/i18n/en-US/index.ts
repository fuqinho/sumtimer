// This is just an example,
// so you can safely delete all default props below

export default {
  failed: 'Action failed',
  success: 'Action was successful',

  tabHome: 'Home',
  tabActivities: 'Activities',
  tabHistory: 'History',
  tabReports: 'Reports',
  tabSettings: 'Settings',

  category: 'Category',
  activity: 'Activity',
  edit: 'Edit',
  delete: 'Delete',
  hours: 'Hours',
  total: 'Total',

  allCategories: 'All categories',
  addCategory: 'Add category',
  addActivity: 'Add activity',

  categoryName: 'Category name',
  activityName: 'Activity name',

  createCategory: 'Create category',
  modifyCategory: 'Edit category',
  createActivity: 'Create activity',
  modifyActivity: 'Edit activity',

  cancelBtn: 'Cancel',
  closeBtn: 'Close',
  deleteBtn: 'Delete',
  saveBtn: 'Save',
  addBtn: 'Add',
  updateBtn: 'Update',
  deleteRecordsBtn: 'Delete records',

  memo: "Memo (What's done, etc...)",
  filter: 'Filter',
  actsToHide: 'Activities to Hide',
  monthlyReport: 'Monthly Report',

  // Settings
  stPreferences: 'Preferences',
  stUiLanguage: 'UI language',

  stFocusMode: 'Focus mode',
  stBlockListUrl: 'Block list (URLs)',
  stBlockListPageTitle: 'Block list (Page titles)',
  stUpdateExtensionSettings: 'Update extension settings',
  stIsRequired: ' is required.',

  stExportImport: 'Export / Import',
  stExportJson: 'Export JSON file',
  stExportJsonDesc: 'Export all stored data as JSON file.',
  stImportJson: 'Import JSON file',
  stImportJsonDesc:
    'Import data from a JSON file, which should be exported by the above button.',
  stExportCsvTogglFree: 'Export CSV file (for Toggle free plan)',
  stExportCsvTogglFreeDesc:
    'Export records as Toggl-compatible CSV data. Some imcompatible data can be missing.',
  stExportCsvTogglPaid: 'Export CSV file (for Toggle paid plan)',
  stExportCsvTogglPaidDesc:
    'Export records as Toggl-compatible CSV data. Some imcompatible data can be missing. Sumtimer activities will be exported as Toggle tasks, which requires paid paln.',
  stExportBtn: 'Export',
  stImportBtn: 'Import',

  stDeleteAccount: 'Delete account',
  stDeleteAccountDesc:
    'Delete your account from Sumtimer. It also deletes all stored data such as records, activities, and categories permanently.',
  stDeleteAccountBtn: 'Delete account',

  // Import of records from external sources
  imTitle: 'Automatic import',
  imDesc:
    'Records the sleep and the exercise that an external source, such as HealthConnector, sends to Sumtimer. A record you make with the timer wins over an imported one of the same time.',
  imSleepActivity: 'Activity for sleep',
  imExerciseActivity: 'Activity for exercise',
  imExerciseTypes: 'Activities for single types of exercise',
  imExerciseTypesHint: 'The types show up here after a preview.',
  imSameAsExercise: 'Same as exercise',
  imEnable: 'Import automatically',
  imEnableHint: 'Choose the activities for sleep and exercise first.',
  imToken: 'Token of the source',
  imTokenIssued: 'Issued on {date}',
  imTokenNone: 'Not issued',
  imIssueToken: 'Issue token',
  imReissueToken: 'Issue again',
  imRevokeToken: 'Revoke',
  imTokenDialogTitle: 'Settings for the source',
  imTokenDialogDesc:
    'Set these in the source that sends the records. The token is shown only now, and a token issued earlier has stopped working.',
  imEndpoint: 'URL',
  imCopied: 'Copied.',
  imStatus: 'Received so far',
  imStateImported: 'Imported',
  imStatePending: 'Waiting',
  imStateSkippedOverlap: 'Skipped: already recorded',
  imStateSkippedUnmapped: 'Skipped: no activity',
  imStateRejected: 'Rejected',
  imLastReceived: 'Last received: {date}',
  imNothingReceived: 'Nothing received yet.',
  imPreview: 'Preview',
  imPreviewTitle: 'What would be imported',
  imPreviewNone: 'There is nothing to import.',
  imSleep: 'Sleep',
  imExercise: 'Exercise',
  imPreviewCounts:
    'import {imported}, skip {skipped} as already recorded, {unmapped} without an activity',
  imCoveredElsewhere:
    '{num} of these would be imported although records of other categories cover them. If they are the same activities, choose an activity of that category above.',
  imApply: 'Import what is waiting',
  imApplied: 'Imported {imported}, skipped {skipped}.',
  imPurge: 'Undo the import',
  imPurgeConfirm:
    'This disables the import and deletes the imported records. Records that you edited stay. What was received can be imported again.',
  imPurged: 'Deleted {purged} imported records. {kept} edited records stay.',
  imFailed: 'The operation failed.',
  imImportedRecord: 'Imported automatically',

  // Dialog/Notification messages,
  msgCategoryNameRequired: 'Category name is required',
  msgActivityNameRequired: 'Activity name is required',
  msgConfirmActivityRecords:
    'Are you OK to delete {num} records about this activity?',
  msgActivityIsImportTarget:
    'Imported records go to this activity. Choose another activity for them in the settings first.',

  // Preset categories / activities
  catWork: 'Work',
  catStudy: 'Study',
  catExercise: 'Exercise',
  catEntertainment: 'Entertainment',
  catRest: 'Rest',
  catOthers: 'Others',

  actGeneralWork: 'General work',
  actGeneralStudy: 'General study',
  actWalking: 'Walking',
  actRunning: 'Running',
  actVideoGame: 'Video game',
  actSleep: 'Sleep',
  actShopping: 'Shopping',
  actHouseCleaning: 'House cleaning',

  ldAppDesc:
    'Sumtimer is a simple time tracker to measure and improve your personal time usage.',
  ldHowToUse: 'How to use',
  ldOrganizeActs: '1. Register activities',
  ldOrganizeActsDesc:
    'Register the activities to be recorded. All activities should be included in one of the categories such as Exercise or Study.',
  ldRecordActs: '2. Record activity times',
  ldRecordActsDesc:
    'Pressing the Play button on an activity starts the recording of the activity and the Stop button completes it.',
  ldReviewRecs: '3. Review records',
  ldReviewRecsDesc:
    'On a weekly basis, you can review the amount of time you spent on each activity and each category, as well as the progress of each weekly target.',
  ldAdditionalFeatures: 'Additional Features',
  ldFocusMode: 'Focus mode',
  ldFocusModeDesc:
    'Using Sumtimer\'s Chrome extension, you can, for example, block Twitter and Youtube while doing activities that belong to the "Study" category.',
  ldWeeklyTargets: 'Weekly targets',
  ldWeeklyTargetsDesc:
    'You can set a target activity time per week for each category and monitor its progress.',
};
