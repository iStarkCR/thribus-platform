//! Agenda e Lembretes pelo EventKit. Datas entram e saem em milissegundos (epoch).
use std::sync::mpsc;
use std::time::Duration;

use block2::RcBlock;
use objc2::rc::{Retained, autoreleasepool};
use objc2::runtime::Bool;
use objc2_event_kit::{EKAlarm, EKAuthorizationStatus, EKEntityType, EKEvent, EKEventStore, EKReminder, EKSpan};
use objc2_foundation::{
  NSArray, NSCalendar, NSCalendarUnit, NSDate, NSDateComponentUndefined, NSError, NSInteger, NSString,
};
use serde::Serialize;
use tauri::WebviewWindow;

use crate::process::blocking;
use crate::windows::trusted;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEvent {
  id: String,
  title: String,
  start: i64,
  end: i64,
  all_day: bool,
  calendar: String,
  location: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderItem {
  id: String,
  title: String,
  list: String,
  due: Option<i64>,
  due_has_time: bool,
}

fn to_ms(date: &NSDate) -> i64 {
  (date.timeIntervalSince1970() * 1000.0).round() as i64
}

fn from_ms(ms: i64) -> Retained<NSDate> {
  NSDate::dateWithTimeIntervalSince1970(ms as f64 / 1000.0)
}

fn denied(entity: EKEntityType) -> String {
  let (app, section) = if entity == EKEntityType::Event { ("Agenda", "Calendários") } else { ("Lembretes", "Lembretes") };
  format!("O app não tem acesso completo a {app}. Libere em Ajustes do Sistema > Privacidade e Segurança > {section}.")
}

/// Abre a base já autorizada. Na primeira vez o macOS pergunta e esta thread espera a resposta.
fn open_store(entity: EKEntityType) -> Result<Retained<EKEventStore>, String> {
  let store = unsafe { EKEventStore::new() };
  let granted = match unsafe { EKEventStore::authorizationStatusForEntityType(entity) } {
    EKAuthorizationStatus::FullAccess => true,
    EKAuthorizationStatus::NotDetermined | EKAuthorizationStatus::WriteOnly => {
      let (tx, rx) = mpsc::channel();
      let answer = RcBlock::new(move |granted: Bool, _: *mut NSError| {
        let _ = tx.send(granted.as_bool());
      });
      let answer_ptr = RcBlock::as_ptr(&answer);
      unsafe {
        if entity == EKEntityType::Event {
          store.requestFullAccessToEventsWithCompletion(answer_ptr);
        } else {
          store.requestFullAccessToRemindersWithCompletion(answer_ptr);
        }
      }
      rx.recv_timeout(Duration::from_secs(180)).map_err(|_| "O pedido de acesso do macOS ficou sem resposta.".to_string())?
    }
    _ => false,
  };
  if granted { Ok(store) } else { Err(denied(entity)) }
}

fn required_title(title: &str) -> Result<Retained<NSString>, String> {
  match title.trim() {
    "" => Err("Falta o título.".into()),
    text => Ok(NSString::from_str(text)),
  }
}

fn calendar_event(event: &EKEvent) -> CalendarEvent {
  unsafe {
    let start = to_ms(&event.startDate());
    let id = event.eventIdentifier().map(|id| id.to_string()).unwrap_or_default();
    CalendarEvent {
      // Evento que se repete tem o mesmo identificador em todas as ocorrências.
      id: format!("{id}:{start}"),
      title: event.title().to_string(),
      start,
      end: to_ms(&event.endDate()),
      all_day: event.isAllDay(),
      calendar: event.calendar().map(|c| c.title().to_string()).unwrap_or_default(),
      location: event.location().map(|l| l.to_string()).filter(|l| !l.trim().is_empty()),
    }
  }
}

/// Eventos do período, já com cada ocorrência dos que se repetem.
#[tauri::command]
pub async fn get_calendar_events(window: WebviewWindow, from: i64, to: i64) -> Result<Vec<CalendarEvent>, String> {
  trusted(&window)?;
  if to <= from {
    return Err("Período inválido.".into());
  }
  blocking(move || {
    autoreleasepool(|_| {
      let store = open_store(EKEntityType::Event)?;
      let found = unsafe {
        let period = store.predicateForEventsWithStartDate_endDate_calendars(&from_ms(from), &from_ms(to), None);
        store.eventsMatchingPredicate(&period)
      };
      let mut events: Vec<CalendarEvent> = found.iter().map(|e| calendar_event(&e)).collect();
      events.sort_by_key(|e| (e.start, !e.all_day));
      Ok(events)
    })
  })
  .await
}

#[tauri::command]
pub async fn create_calendar_event(
  window: WebviewWindow, title: String, start: i64, end: i64, notes: Option<String>,
) -> Result<(), String> {
  trusted(&window)?;
  if end < start {
    return Err("O fim do evento está antes do começo.".into());
  }
  blocking(move || {
    autoreleasepool(|_| {
      let title = required_title(&title)?;
      let store = open_store(EKEntityType::Event)?;
      unsafe {
        let calendar = store.defaultCalendarForNewEvents().ok_or("Escolha uma agenda padrão no app Calendário.")?;
        let event = EKEvent::eventWithEventStore(&store);
        event.setTitle(Some(&title));
        event.setStartDate(Some(&from_ms(start)));
        event.setEndDate(Some(&from_ms(end)));
        event.setNotes(notes.map(|n| NSString::from_str(&n)).as_deref());
        event.setCalendar(Some(&calendar));
        store
          .saveEvent_span_error(&event, EKSpan::ThisEvent)
          .map_err(|e| format!("A Agenda não salvou o evento: {}", e.localizedDescription()))
      }
    })
  })
  .await
}

fn reminder_item(reminder: &EKReminder) -> ReminderItem {
  unsafe {
    let due = reminder.dueDateComponents();
    ReminderItem {
      id: reminder.calendarItemIdentifier().to_string(),
      title: reminder.title().to_string(),
      list: reminder.calendar().map(|c| c.title().to_string()).unwrap_or_default(),
      due: due.as_ref().and_then(|d| NSCalendar::currentCalendar().dateFromComponents(d)).map(|d| to_ms(&d)),
      due_has_time: due.is_some_and(|d| d.hour() != NSDateComponentUndefined as NSInteger),
    }
  }
}

#[tauri::command]
pub async fn list_reminders(window: WebviewWindow) -> Result<Vec<ReminderItem>, String> {
  trusted(&window)?;
  blocking(|| {
    autoreleasepool(|_| {
      let store = open_store(EKEntityType::Reminder)?;
      let (tx, rx) = mpsc::channel();
      let done = RcBlock::new(move |found: *mut NSArray<EKReminder>| {
        let items: Vec<ReminderItem> = unsafe { found.as_ref() }.map(|f| f.iter().map(|r| reminder_item(&r)).collect()).unwrap_or_default();
        let _ = tx.send(items);
      });
      unsafe {
        let open = store.predicateForIncompleteRemindersWithDueDateStarting_ending_calendars(None, None, None);
        store.fetchRemindersMatchingPredicate_completion(&open, &done);
      }
      let mut items = rx.recv_timeout(Duration::from_secs(30)).map_err(|_| "O app Lembretes não respondeu.".to_string())?;
      items.sort_by_key(|r| r.due.unwrap_or(i64::MAX));
      Ok(items)
    })
  })
  .await
}

#[tauri::command]
pub async fn create_reminder(
  window: WebviewWindow, title: String, due: Option<i64>, due_has_time: bool, notes: Option<String>,
) -> Result<(), String> {
  trusted(&window)?;
  blocking(move || {
    autoreleasepool(|_| {
      let title = required_title(&title)?;
      let store = open_store(EKEntityType::Reminder)?;
      unsafe {
        let list = store.defaultCalendarForNewReminders().ok_or("Escolha uma lista padrão no app Lembretes.")?;
        let reminder = EKReminder::reminderWithEventStore(&store);
        reminder.setTitle(Some(&title));
        reminder.setNotes(notes.map(|n| NSString::from_str(&n)).as_deref());
        reminder.setCalendar(Some(&list));
        if let Some(due) = due {
          let date = from_ms(due);
          let mut units = NSCalendarUnit::Year | NSCalendarUnit::Month | NSCalendarUnit::Day;
          if due_has_time {
            units |= NSCalendarUnit::Hour | NSCalendarUnit::Minute;
            // Sem alarme o Lembretes mostra o horário, mas não avisa na hora.
            reminder.addAlarm(&EKAlarm::alarmWithAbsoluteDate(&date));
          }
          reminder.setDueDateComponents(Some(&NSCalendar::currentCalendar().components_fromDate(units, &date)));
        }
        store
          .saveReminder_commit_error(&reminder, true)
          .map_err(|e| format!("O Lembretes não salvou: {}", e.localizedDescription()))
      }
    })
  })
  .await
}

#[tauri::command]
pub async fn complete_reminder(window: WebviewWindow, id: String) -> Result<(), String> {
  trusted(&window)?;
  blocking(move || {
    autoreleasepool(|_| {
      let store = open_store(EKEntityType::Reminder)?;
      unsafe {
        let reminder = store
          .calendarItemWithIdentifier(&NSString::from_str(&id))
          .and_then(|item| item.downcast::<EKReminder>().ok())
          .ok_or("Este lembrete não existe mais.")?;
        reminder.setCompleted(true);
        store
          .saveReminder_commit_error(&reminder, true)
          .map_err(|e| format!("O Lembretes não salvou: {}", e.localizedDescription()))
      }
    })
  })
  .await
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn dates_keep_the_millisecond() {
    for ms in [0, 1_798_324_200_123, -86_400_000] {
      assert_eq!(to_ms(&from_ms(ms)), ms);
    }
  }

  #[test]
  fn denied_access_points_to_the_right_setting() {
    assert!(denied(EKEntityType::Event).ends_with("Privacidade e Segurança > Calendários."));
    assert!(denied(EKEntityType::Reminder).ends_with("Privacidade e Segurança > Lembretes."));
    assert!(required_title("  ").is_err());
  }
}
