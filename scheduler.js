/* eslint-disable no-irregular-whitespace */
const admin = require('firebase-admin');
const { getDatabase } = require('firebase-admin/database');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

if (!admin.apps.length) {
  admin.initializeApp();
}

/* -----------------------------
   SITE LIST (used by batch run)


/* -----------------------------
   HELPERS
   ----------------------------- */
const calculateEnergyExactly = (voltage, current, timeInterval) => {
  if (voltage != null && current != null && !isNaN(voltage) && !isNaN(current)) {
    // kWh = V * I * (timeInterval in minutes) * 60 / (1000 * 3600)
    return (voltage * current * timeInterval * 60) / (1000 * 3600);
  }
  return 0;
};

const roundTo2Decimals = (value) => {
  if (value == null || isNaN(value)) return 0;
  return Number(parseFloat(value).toFixed(2));
};

// Convert epoch seconds → IST date object, so YYYY-MM-DD corresponds to IST day
const getKolkataDateStr = (timestamp) => {
  return new Date(timestamp * 1000).toLocaleDateString("en-CA", {
    timeZone: "Asia/Kolkata"
  });
};



const getTodayKolkata = () => {
  const kolkataOffsetMs = (5 * 60 + 30) * 60 * 1000;
  const now = new Date();
  return new Date(now.getTime() + kolkataOffsetMs).toISOString().split("T")[0];
};

/* -----------------------------
   INCREMENTAL PER-SITE PROCESSOR
   ----------------------------- */
const processHistoricalDataForSite = async (site) => {
  try {
    console.log(`Starting INCREMENTAL processing for: ${site.name} (${site.siteId})`);

    const siteId = site.siteId;
    const timeInterval = site.timeInterval;
    const db = getDatabase();
    const firestore = getFirestore();

    // 1) Determine incremental window via lastProcessedTs
    const siteDocRef = firestore.collection('HistoricalReadings').doc(siteId);
    const siteDoc = await siteDocRef.get();

    const nowEpoch = Math.floor(Date.now() / 1000);
    const lastProcessedTs = siteDoc.exists && typeof siteDoc.data()?.lastProcessedTs === 'number'
      ? siteDoc.data().lastProcessedTs
      : 0;

      console.log("Last Processed Timestamp:", lastProcessedTs);
    const startTimestamp = lastProcessedTs > 0 ? lastProcessedTs + 1 : 0;
    const endTimestamp = nowEpoch;

    if (startTimestamp > endTimestamp) {
      console.log(`No new window for ${siteId}. start=${startTimestamp}, end=${endTimestamp}`);
      await siteDocRef.set({
        lastProcessedTs: endTimestamp,
        lastProcessedAtUTC: new Date().toISOString()
      }, { merge: true });
      return {
        siteId, siteName: site.name, message: 'No new data',
        dataPointsProcessed: 0, invalidDataPoints: 0,
        sessionTotals: { solar: '0.00', grid: '0.00', load: '0.00' }
      };
    }

    console.log(`Window for ${siteId}: ${startTimestamp} → ${endTimestamp} (IST today: ${getTodayKolkata()})`);

    // 2) Fetch only NEW points from RTDB
    const dataRef = db.ref(`data/${site.path}/timestamp`)
      .orderByKey()
      .startAt(String(startTimestamp))
      .endAt(String(endTimestamp));

    const snapshot = await Promise.race([
      dataRef.once('value'),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Database query timeout')), 60000))
    ]);

    let dataPointsProcessed = 0;
    let invalidDataPoints = 0;

    // Accumulate per-month & per-day increments
    // increments = { 'YYYY-MM': { yearStr, mm, month:{solar,grid,load}, days:{ 'DD': {solar,grid,load} } } }
    const increments = {};

    if (snapshot.exists()) {
      snapshot.forEach(child => {
        const ts = Number(child.key);
        const v = child.val();

        if (!ts || isNaN(ts) || !v || typeof v !== 'object') {
          invalidDataPoints++;
          return;
        }

        const solar = calculateEnergyExactly(v.solarVoltage,    v.solarCurrent,    timeInterval);
        const grid  = calculateEnergyExactly(v.gridVoltage,     v.gridCurrent,     timeInterval);
        const load  = calculateEnergyExactly(v.inverterVoltage, v.inverterCurrent, timeInterval);

        if ([solar, grid, load].some(x => isNaN(x))) {
          invalidDataPoints++;
          return;
        }

        // Bucket by IST calendar
        
        const dateStr  = getKolkataDateStr(ts); // already YYYY-MM-DD in IST
const monthStr = dateStr.slice(0, 7);
const dayStr   = dateStr.slice(8, 10);
        const yearStr  = monthStr.slice(0, 4);
        const mm       = monthStr.slice(5, 7);

        if (!increments[monthStr]) {
          increments[monthStr] = {
            yearStr, mm,
            month: { solar: 0, grid: 0, load: 0 },
            days: {}
          };
        }
        if (!increments[monthStr].days[dayStr]) {
          increments[monthStr].days[dayStr] = { solar: 0, grid: 0, load: 0 };
        }

        // Accumulate (keep full precision; round when writing)
        increments[monthStr].month.solar += solar;
        increments[monthStr].month.grid  += grid;
        increments[monthStr].month.load  += load;

        increments[monthStr].days[dayStr].solar += solar;
        increments[monthStr].days[dayStr].grid  += grid;
        increments[monthStr].days[dayStr].load  += load;

        dataPointsProcessed++;
      });
    }

    if (dataPointsProcessed === 0) {
      console.log(`No new points for ${siteId} in ${startTimestamp} → ${endTimestamp}`);
      await siteDocRef.set({
        lastProcessedTs: endTimestamp,
        lastProcessedAtUTC: new Date().toISOString()
      }, { merge: true });
      return {
        siteId, siteName: site.name, message: 'No new data',
        dataPointsProcessed: 0, invalidDataPoints,
        sessionTotals: { solar: '0.00', grid: '0.00', load: '0.00' }
      };
    }

    // 3) Batch write with atomic increments — use UPDATE (not set) for dotted paths
    const batch = firestore.batch();
    let sessionSolar = 0, sessionGrid = 0, sessionLoad = 0;

    for (const [monthStr, bucket] of Object.entries(increments)) {
      const { yearStr, mm } = bucket;
      const monthRef = siteDocRef.collection('monthly').doc(monthStr);
      const yearRef  = siteDocRef.collection('yearly').doc(yearStr);

      // Make sure the docs exist (no dotted keys here)
      batch.set(monthRef, { month_start: new Date(`${monthStr}-01T00:00:00.000Z`).toISOString() }, { merge: true });
      batch.set(yearRef,  { year_start:  new Date(`${yearStr}-01-01T00:00:00.000Z`).toISOString()  }, { merge: true });

      // Round month totals before incrementing
      const monthSolarInc = roundTo2Decimals(bucket.month.solar);
      const monthGridInc  = roundTo2Decimals(bucket.month.grid);
      const monthLoadInc  = roundTo2Decimals(bucket.month.load);

      sessionSolar += monthSolarInc;
      sessionGrid  += monthGridInc;
      sessionLoad  += monthLoadInc;

      // (a) Month totals — dotted paths via UPDATE
      batch.update(monthRef, {
        solar_energy_kwh: FieldValue.increment(monthSolarInc),
        grid_energy_kwh:  FieldValue.increment(monthGridInc),
        load_energy_kwh:  FieldValue.increment(monthLoadInc),
        energy_kwh:       FieldValue.increment(monthSolarInc) // back-compat = solar
      });

      // (b) Day buckets — dotted paths via UPDATE
      const dayUpdate = {};
      for (const [dd, vals] of Object.entries(bucket.days)) {
        const dS = roundTo2Decimals(vals.solar);
        const dG = roundTo2Decimals(vals.grid);
        const dL = roundTo2Decimals(vals.load);
        dayUpdate[`days.${dd}.solar`] = FieldValue.increment(dS);
        dayUpdate[`days.${dd}.grid`]  = FieldValue.increment(dG);
        dayUpdate[`days.${dd}.load`]  = FieldValue.increment(dL);
      }
      batch.update(monthRef, dayUpdate);

      // (c) Year aggregates — dotted paths via UPDATE
      batch.update(yearRef, {
        [`months.${mm}.solar`]: FieldValue.increment(monthSolarInc),
        [`months.${mm}.grid`]:  FieldValue.increment(monthGridInc),
        [`months.${mm}.load`]:  FieldValue.increment(monthLoadInc),
        [`months.${mm}.total`]: FieldValue.increment(monthSolarInc), // back-compat
        solarYearTotal: FieldValue.increment(monthSolarInc),
        gridYearTotal:  FieldValue.increment(monthGridInc),
        loadYearTotal:  FieldValue.increment(monthLoadInc),
        yearTotal:      FieldValue.increment(monthSolarInc)
      });
    }

    // Update the site cursor
    batch.set(siteDocRef, {
      lastProcessedTs: endTimestamp,
      lastProcessedAtUTC: new Date().toISOString()
    }, { merge: true });

    await batch.commit();

    return {
      siteId,
      siteName: site.name,
      message: 'Incremental data saved successfully',
      dataPointsProcessed,
      invalidDataPoints,
      
      sessionTotals: {
        solar: sessionSolar.toFixed(2),
        grid:  sessionGrid.toFixed(2),
        load:  sessionLoad.toFixed(2)
      }
    };

  } catch (err) {
    console.error(`Error processing site ${site.siteId}:`, err);
    throw {
      siteId: site.siteId,
      siteName: site.name,
      error: err.message
    };
  }
};






exports.SingleSiteHistoricalReadings = async (site) => {
  return await processHistoricalDataForSite(site);
};
