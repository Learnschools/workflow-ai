package com.workflowai.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Fires when a scheduled reminder is due, even if the app is not running. */
public class ReminderReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        Reminders.show(ctx, intent.getIntExtra("id", 0), intent.getStringExtra("title"), intent.getStringExtra("body"));
    }
}
