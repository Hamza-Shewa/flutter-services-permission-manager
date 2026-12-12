import 'reason_sheet.dart';
import 'sheets.dart';

class CardsPage extends StatelessWidget {
  const CardsPage({super.key});
  @override
  Widget build(BuildContext context) => TextButton(
        onPressed: () {
          Toast.show('opening');
          ReasonSheet.show(
            context,
            onConfirm: (reason) {
              showDialog(context: context, builder: (_) => ConfirmDialog(onOk: () => context.go('/done')));
            },
          );
        },
        child: const Text('Replace card'),
      );
}

class ConfirmDialog extends StatelessWidget {
  final VoidCallback onOk;
  const ConfirmDialog({super.key, required this.onOk});
  @override
  Widget build(BuildContext context) => TextButton(onPressed: onOk, child: const Text('OK'));
}

class DonePage extends StatelessWidget { const DonePage({super.key}); Widget build(BuildContext c) => Container(); }
