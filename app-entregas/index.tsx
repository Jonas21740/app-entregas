import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  FlatList, // Mantido na importação, mas não será usado na renderização
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';

// --- Definição de Tipos (Interfaces) ---
interface Delivery {
  ID_Entrega: string;
  Nome_Cliente: string;
  Endereco: string;
  Item: string;
  Status: string;
  Pago: 'Sim' | 'Não';
  Meio_Pagamento: string;
  Valor: string;
}

// --- Variáveis de Configuração ---
const GOOGLE_SHEET_READ_URL = 'URL DA PLANILHA';
const GOOGLE_APPS_SCRIPT_WRITE_URL = 'URL DO APP SCRIPT'; // Certifique-se de que este é o URL de execução, não o de edição!

const DELIVERY_LIST_STORAGE_KEY = '@deliveries_list';
const PENDING_SYNC_STORAGE_KEY = '@pending_sync_deliveries';
const SYNC_INTERVAL_MS = 600000; // ALTERADO: Sincroniza a cada 10 minutos (600.000 milissegundos)

const STATUS_OPTIONS = ['Pendente', 'Em Rota', 'Entregue'];
const PAYMENT_METHOD_OPTIONS = ['Dinheiro', 'Cartão', 'Pix', 'À Prazo']; 

// --- Componente Principal do Aplicativo ---
export default function App() {
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [pendingSyncDeliveries, setPendingSyncDeliveries] = useState<Delivery[]>([]);
  const [isOnline, setIsOnline] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [selectedDelivery, setSelectedDelivery] = useState<Delivery | null>(null);
  const [isModalVisible, setIsModalVisible] = useState<boolean>(false);
  const [isStatusPickerVisible, setIsStatusPickerVisible] = useState<boolean>(false);
  const [isPaymentPickerVisible, setIsPaymentPickerVisible] = useState<boolean>(false);

  // --- Funções de Armazenamento Local (AsyncStorage) ---
  const loadDeliveriesFromStorage = useCallback(async () => {
    try {
      const storedDeliveries = await AsyncStorage.getItem(DELIVERY_LIST_STORAGE_KEY);
      if (storedDeliveries) {
        setDeliveries(JSON.parse(storedDeliveries) as Delivery[]);
      }
      const storedPending = await AsyncStorage.getItem(PENDING_SYNC_STORAGE_KEY);
      if (storedPending) {
        setPendingSyncDeliveries(JSON.parse(storedPending) as Delivery[]);
      }
    } catch (error: unknown) {
      console.error('Erro ao carregar dados do AsyncStorage:', error);
      Alert.alert('Erro', `Não foi possível carregar os dados locais: ${(error as Error).message}`);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const saveDeliveriesToStorage = useCallback(async (data: Delivery[]) => {
    try {
      await AsyncStorage.setItem(DELIVERY_LIST_STORAGE_KEY, JSON.stringify(data));
      setDeliveries(data);
    } catch (error: unknown) {
      console.error('Erro ao salvar entregas no AsyncStorage:', error);
    }
  }, []);

  const savePendingSyncToStorage = useCallback(async (data: Delivery[]) => {
    try {
      await AsyncStorage.setItem(PENDING_SYNC_STORAGE_KEY, JSON.stringify(data));
      setPendingSyncDeliveries(data);
    } catch (error: unknown) {
      console.error('Erro ao salvar pendentes no AsyncStorage:', error);
    }
  }, []);

  // --- Funções de Sincronização ---
  const fetchOnlineDeliveries = useCallback(async (): Promise<Delivery[] | null> => {
    try {
      setIsLoading(true);
      const response = await fetch(GOOGLE_SHEET_READ_URL);
      const csvText = await response.text();

      if (!response.ok) {
        throw new Error(`Erro HTTP: ${response.status} - ${csvText}`);
      }

      const lines = csvText.split('\n').filter(line => line.trim() !== '');
      if (lines.length <= 1) {
        console.warn('Planilha online vazia ou com apenas cabeçalho.');
        return [];
      }

      const headers = lines[0].split(',').map(h => h.trim());
      const parsedDeliveries: Delivery[] = lines.slice(1).map(line => {
        const values = line.split(',').map(v => v.trim());
        const delivery: Partial<Delivery> = {};
        headers.forEach((header, index) => {
          (delivery as any)[header] = values[index];
        });
        return delivery as Delivery;
      });

      console.log('Entregas online carregadas:', parsedDeliveries);
      return parsedDeliveries;
    } catch (error: unknown) {
      console.error('Erro ao buscar entregas online:', error);
      Alert.alert('Erro', `Não foi possível carregar entregas online: ${(error as Error).message}`);
      return null;
    } finally {
      setIsLoading(false);
    }
  }, []);

  const sendDeliveryToAppsScript = useCallback(async (deliveryData: Delivery): Promise<boolean> => {
    try {
      console.log('Enviando para Apps Script:', deliveryData);
      const response = await fetch(GOOGLE_APPS_SCRIPT_WRITE_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(deliveryData),
      });
      const result = await response.json();
      console.log('Resposta do Apps Script:', result);
      return result.success;
    } catch (error: unknown) {
      console.error('Erro ao enviar para Apps Script:', error);
      Alert.alert('Erro de Sincronização', `Falha ao enviar dados para a planilha: ${(error as Error).message}`);
      return false;
    }
  }, []);

  const syncPendingDeliveries = useCallback(async () => {
    if (!isOnline || isSyncing || pendingSyncDeliveries.length === 0) {
      return;
    }

    setIsSyncing(true);
    console.log('Iniciando sincronização de pendências...');

    let currentPending = [...pendingSyncDeliveries];
    let successfulSyncs = 0;

    for (let i = 0; i < currentPending.length; i++) {
      const deliveryToSync = currentPending[i];
      const success = await sendDeliveryToAppsScript(deliveryToSync);

      if (success) {
        successfulSyncs++;
        currentPending.splice(i, 1);
        i--;
      } else {
        console.warn(`Falha ao sincronizar ID ${deliveryToSync.ID_Entrega}. Tentando novamente mais tarde.`);
        break;
      }
    }

    if (successfulSyncs > 0) {
      await savePendingSyncToStorage(currentPending);
      Alert.alert('Sincronização', `${successfulSyncs} entrega(s) sincronizada(s) com sucesso!`);
    }

    setIsSyncing(false);
    console.log('Sincronização de pendências finalizada.');
  }, [isOnline, isSyncing, pendingSyncDeliveries, sendDeliveryToAppsScript, savePendingSyncToStorage]);

  // --- Efeitos (useEffect) ---
  useEffect(() => {
    loadDeliveriesFromStorage();

    const unsubscribeNetInfo = NetInfo.addEventListener(state => {
      setIsOnline(state.isConnected || false);
      console.log('Status de conexão:', state.isConnected ? 'Online' : 'Offline');
    });

    return () => unsubscribeNetInfo();
  }, [loadDeliveriesFromStorage]);

  useEffect(() => {
    if (isOnline) {
      const syncAndFetch = async () => {
        await syncPendingDeliveries();
        const onlineData = await fetchOnlineDeliveries();
        if (onlineData) {
          await saveDeliveriesToStorage(onlineData);
        }
      };
      syncAndFetch();
    }
  }, [isOnline, syncPendingDeliveries, fetchOnlineDeliveries, saveDeliveriesToStorage]);

  useEffect(() => {
    const interval = setInterval(() => {
      syncPendingDeliveries();
    }, SYNC_INTERVAL_MS); 

    return () => clearInterval(interval);
  }, [syncPendingDeliveries]);

  // --- Funções de Manipulação da UI e Dados ---
  const handleSaveDelivery = useCallback(async (updatedDelivery: Delivery) => {
    console.log('Salvando localmente:', updatedDelivery);

    const updatedDeliveriesList = deliveries.map(d =>
      d.ID_Entrega === updatedDelivery.ID_Entrega ? updatedDelivery : d
    );
    await saveDeliveriesToStorage(updatedDeliveriesList);

    const newPending = [...pendingSyncDeliveries, updatedDelivery];
    await savePendingSyncToStorage(newPending);

    Alert.alert('Sucesso', 'Alterações salvas localmente e na fila de sincronização.');
    setIsModalVisible(false);
  }, [deliveries, pendingSyncDeliveries, saveDeliveriesToStorage, savePendingSyncToStorage]);

  const openEditModal = useCallback((delivery: Delivery) => {
    setSelectedDelivery(delivery);
    setIsModalVisible(true);
  }, []);

  // --- Renderização da UI ---
  const renderDeliveryItem = useCallback(({ item }: { item: Delivery }) => (
    <TouchableOpacity
      onPress={() => openEditModal(item)}
      style={styles.deliveryItem}
    >
      <View style={styles.deliveryInfoContainer}>
        <Text style={styles.deliveryClientName}>{item.Nome_Cliente}</Text>
        <Text style={styles.deliveryAddress}>{item.Endereco}</Text>
        <Text style={styles.deliveryItemName}>{item.Item}</Text>
        <Text style={styles.deliveryValue}>Valor: R$ {item.Valor}</Text>
      </View>
      <View style={styles.deliveryStatusContainer}>
        <Text style={styles.deliveryStatus}>{item.Status}</Text>
        <Text style={styles.deliveryPaid}>{item.Pago === 'Sim' ? 'Pago' : 'Não Pago'}</Text>
        {item.Pago === 'Sim' && <Text style={styles.deliveryPaymentMethod}>{item.Meio_Pagamento}</Text>}
      </View>
    </TouchableOpacity>
  ), [openEditModal]);

  return (
    <View style={styles.container}>
      <StatusBar style="auto" />
      {/* Cabeçalho */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>ATR Entregas</Text>
        <Text style={styles.headerStatus}>Status: {isOnline ? 'Online' : 'Offline'}</Text>
        {/* REMOVIDO: O ActivityIndicator que ficava rodando o tempo todo */}
        {/* {(isSyncing || isLoading) && <ActivityIndicator size="small" color="#fff" style={styles.activityIndicator} />} */}
      </View>

      {/* Lista de Entregas */}
      <FlatList
        data={deliveries}
        keyExtractor={(item) => item.ID_Entrega}
        renderItem={renderDeliveryItem}
        contentContainerStyle={styles.flatListContent}
        ListEmptyComponent={
          !isLoading ? (
            <Text style={styles.emptyListText}>Nenhuma entrega encontrada.</Text>
          ) : null
        }
      />

      {/* Modal de Edição de Entrega */}
      <Modal
        animationType="slide"
        transparent={true}
        visible={isModalVisible}
        onRequestClose={() => setIsModalVisible(false)}
      >
        <ScrollView contentContainerStyle={styles.modalOverlay}>
          {selectedDelivery && (
            <View style={styles.modalContent}>
              <Text style={styles.modalTitle}>Editar Entrega</Text>

              <Text style={styles.modalLabel}>ID: {selectedDelivery.ID_Entrega}</Text>
              <Text style={styles.modalLabel}>Cliente: {selectedDelivery.Nome_Cliente}</Text>
              <Text style={styles.modalLabelBottom}>Endereço: {selectedDelivery.Endereco}</Text>

              {/* Campo de Valor - AGORA NÃO EDITÁVEL */}
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Valor (R$):</Text>
                <TextInput
                  style={[styles.textInput, styles.readOnlyInput]}
                  value={selectedDelivery.Valor}
                  editable={false}
                  placeholder="Ex: 15.50"
                />
              </View>

              {/* Seletor de Status */}
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Status:</Text>
                <TouchableOpacity
                  onPress={() => setIsStatusPickerVisible(true)}
                  style={styles.pickerButton}
                >
                  <Text style={styles.pickerButtonText}>{selectedDelivery.Status}</Text>
                  <Text style={styles.pickerButtonIcon}>▼</Text>
                </TouchableOpacity>
              </View>

              {/* Seletor de Pago */}
              <View style={styles.switchGroup}>
                <Text style={styles.inputLabel}>Pago:</Text>
                <Switch
                  trackColor={{
                    false: '#9CA3AF', // gray-400
                    true: '#22C55E' // green-500
                  }}
                  thumbColor={selectedDelivery.Pago === 'Sim' ? '#15803D' : '#E5E7EB'} // green-700 : gray-200
                  ios_backgroundColor="#D1D5DB" // gray-300
                  onValueChange={(value) => setSelectedDelivery({ ...selectedDelivery, Pago: value ? 'Sim' : 'Não' })}
                  value={selectedDelivery.Pago === 'Sim'}
                />
              </View>

              {/* Seletor de Meio de Pagamento (aparece se Pago for Sim) */}
              {selectedDelivery.Pago === 'Sim' && (
                <View style={styles.inputGroup}>
                  <Text style={styles.inputLabel}>Meio de Pagamento:</Text>
                  <TouchableOpacity
                    onPress={() => setIsPaymentPickerVisible(true)}
                    style={styles.pickerButton}
                  >
                    <Text style={styles.pickerButtonText}>{selectedDelivery.Meio_Pagamento}</Text>
                    <Text style={styles.pickerButtonIcon}>▼</Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* Botões de Ação */}
              <TouchableOpacity
                onPress={() => handleSaveDelivery(selectedDelivery)}
                style={styles.saveButton}
              >
                <Text style={styles.buttonText}>Salvar Alterações</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => setIsModalVisible(false)}
                style={styles.cancelButton}
              >
                <Text style={styles.buttonText}>Cancelar</Text>
              </TouchableOpacity>
            </View>
          )}
        </ScrollView>
      </Modal>

      {/* Modal para Seleção de Status */}
      <Modal
        animationType="fade"
        transparent={true}
        visible={isStatusPickerVisible}
        onRequestClose={() => setIsStatusPickerVisible(false)}
      >
        <View style={styles.pickerOverlay}>
          <View style={styles.pickerContent}>
            <Text style={styles.pickerTitle}>Selecionar Status</Text>
            {STATUS_OPTIONS.map((status, index) => (
              <TouchableOpacity
                key={status}
                onPress={() => {
                  setSelectedDelivery(prev => prev ? { ...prev, Status: status } : null);
                  setIsStatusPickerVisible(false);
                }}
                style={[styles.pickerOption, index === STATUS_OPTIONS.length - 1 && styles.pickerOptionLast]}
              >
                <Text style={styles.pickerOptionText}>{status}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              onPress={() => setIsStatusPickerVisible(false)}
              style={styles.pickerCloseButton}
            >
              <Text style={styles.pickerCloseButtonText}>Fechar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Modal para Seleção de Meio de Pagamento */}
      <Modal
        animationType="fade"
        transparent={true}
        visible={isPaymentPickerVisible}
        onRequestClose={() => setIsPaymentPickerVisible(false)}
      >
        <View style={styles.pickerOverlay}>
          <View style={styles.pickerContent}>
            <Text style={styles.pickerTitle}>Selecionar Meio de Pagamento</Text>
            {PAYMENT_METHOD_OPTIONS.map((method, index) => (
              <TouchableOpacity
                key={method}
                onPress={() => {
                  setSelectedDelivery(prev => prev ? { ...prev, Meio_Pagamento: method } : null);
                  setIsPaymentPickerVisible(false);
                }}
                style={[styles.pickerOption, index === PAYMENT_METHOD_OPTIONS.length - 1 && styles.pickerOptionLast]}
              >
                <Text style={styles.pickerOptionText}>{method}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              onPress={() => setIsPaymentPickerVisible(false)}
              style={styles.pickerCloseButton}
            >
              <Text style={styles.pickerCloseButtonText}>Fechar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// --- Definição de Estilos com StyleSheet.create ---
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F3F4F6', // gray-100
  },
  header: {
    padding: 16,
    backgroundColor: '#15803D', // green-700
    borderBottomLeftRadius: 12,
    borderBottomRightRadius: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3.84,
    elevation: 5,
  },
  headerTitle: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#FFFFFF', // white
    textAlign: 'center',
    marginBottom: 8,
  },
  headerStatus: {
    fontSize: 14,
    color: '#FFFFFF', // white
    textAlign: 'center',
  },
  activityIndicator: {
    marginTop: 8,
  },
  flatListContent: {
    padding: 16,
  },
  emptyListText: {
    textAlign: 'center',
    color: '#6B7280', // gray-500
    marginTop: 40,
  },
  deliveryItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
    borderColor: '#E5E7EB', // gray-200
    backgroundColor: '#FFFFFF', // white
    borderRadius: 8,
    marginBottom: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  deliveryInfoContainer: {
    flex: 1,
  },
  deliveryClientName: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#1F2937', // gray-800
  },
  deliveryAddress: {
    fontSize: 14,
    color: '#4B5563', // gray-600
  },
  deliveryItemName: {
    fontSize: 14,
    color: '#4B5563', // gray-600
  },
  deliveryValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#16A34A', // green-700
  },
  deliveryStatusContainer: {
    alignItems: 'flex-end',
  },
  deliveryStatus: {
    fontSize: 16,
    fontWeight: '600',
    color: '#22C55E', // green-600
  },
  deliveryPaid: {
    fontSize: 14,
    color: '#6B7280', // gray-500
  },
  deliveryPaymentMethod: {
    fontSize: 12,
    color: '#6B7280', // gray-500
  },
  modalOverlay: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    padding: 16,
  },
  modalContent: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: '#FFFFFF',
    padding: 24,
    borderRadius: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 10,
  },
  modalTitle: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#1F2937',
    marginBottom: 16,
    textAlign: 'center',
  },
  modalLabel: {
    fontSize: 18,
    fontWeight: '600',
    color: '#374151',
    marginBottom: 8,
  },
  modalLabelBottom: {
    fontSize: 18,
    fontWeight: '600',
    color: '#374151',
    marginBottom: 16,
  },
  inputGroup: {
    marginBottom: 16,
  },
  inputLabel: {
    fontSize: 16,
    color: '#4B5563',
    marginBottom: 4,
  },
  textInput: {
    borderWidth: 1,
    borderColor: '#D1D5DB',
    padding: 12,
    borderRadius: 8,
    fontSize: 16,
    color: '#1F2937',
  },
  readOnlyInput: {
    backgroundColor: '#E5E7EB', // gray-200
    color: '#6B7280', // gray-500
  },
  pickerButton: {
    borderWidth: 1,
    borderColor: '#D1D5DB',
    padding: 12,
    borderRadius: 8,
    backgroundColor: '#F9FAFB',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  pickerButtonText: {
    fontSize: 16,
    color: '#1F2937',
  },
  pickerButtonIcon: {
    color: '#6B7280',
  },
  switchGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  saveButton: {
    backgroundColor: '#16A34A',
    padding: 16,
    borderRadius: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3.84,
    elevation: 5,
    marginBottom: 12,
  },
  cancelButton: {
    backgroundColor: '#6B7280',
    padding: 16,
    borderRadius: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3.84,
    elevation: 5,
  },
  buttonText: {
    color: '#FFFFFF',
    textAlign: 'center',
    fontSize: 18,
    fontWeight: 'bold',
  },
  pickerOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
  },
  pickerContent: {
    width: '80%',
    backgroundColor: '#FFFFFF',
    padding: 24,
    borderRadius: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 10,
  },
  pickerTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#1F2937',
    marginBottom: 16,
    textAlign: 'center',
  },
  pickerOption: {
    padding: 12,
    borderBottomWidth: 1,
    borderColor: '#E5E7EB',
  },
  pickerOptionLast: {
    borderBottomWidth: 0,
  },
  pickerOptionText: {
    fontSize: 18,
    color: '#1F2937',
  },
  pickerCloseButton: {
    marginTop: 16,
    backgroundColor: '#D1D5DB',
    padding: 12,
    borderRadius: 8,
  },
  pickerCloseButtonText: {
    color: '#1F2937',
    textAlign: 'center',
  },
});